import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from tests.test_ha_migration import convert_automation
from tools.migration_shadow import ReplayInputError, shadow
from tools.replay_capture import capture

EXAMPLE = Path(__file__).parents[1] / "tools/migration_shadow_examples"


@pytest.fixture
def proposal():
    return convert_automation(
        {
            "id": "Hall Lights",
            "triggers": [{"trigger": "state", "entity_id": "binary_sensor.hall", "to": "on"}],
            "actions": [{"action": "light.turn_on", "target": {"entity_id": "light.hall"}}],
        },
        source_entity_id="automation.hall_lights",
    )


def replay(history):
    return capture(
        history,
        {"binary_sensor.hall": set(), "light.hall": set()},
        datetime.fromisoformat("2026-01-15T18:00:00Z"),
        datetime.fromisoformat("2026-01-15T18:05:00Z"),
        ZoneInfo("UTC"),
        allow_missing=True,
    )


@pytest.fixture
def history():
    return json.loads((EXAMPLE / "history.json").read_text())


async def test_real_proposal_and_capture(proposal, history):
    report = await shadow(proposal, replay(history)[0])
    assert report["sample_counts"] == {"coalesced_match": 1, "divergence": 1}
    assert [row["first_ms"] for row in report["intervals"]] == [60_000, 120_000]
    assert "light.hall" not in json.dumps(report)


async def test_missing_and_preexisting_are_not_matches(proposal, history):
    report = await shadow(proposal, replay(history[:1])[0])
    assert report["sample_counts"] == {"missing_observation": 1}
    assert report["coverage"]["fields_without_any_usable_observation"] == 1
    history[1][0]["state"] = "on"
    report = await shadow(proposal, replay(history)[0], grace_ms=60_000)
    assert report["sample_counts"] == {"preexisting": 1, "divergence": 1}


async def test_unavailable_trigger_prevents_comparison(proposal, history):
    history[0][-1]["state"] = "unavailable"
    report = await shadow(proposal, replay(history)[0])
    assert report["comparison"] == "missing_trigger_coverage"
    assert report["sample_counts"] == {}


@pytest.mark.parametrize(
    ("edit", "error"),
    [
        (lambda text: "&expanded\n" + text, "anchors"),
        (lambda text: text.replace("  while:", "  after: 2s\n  while:"), "unsupported rule"),
        (lambda text: text.replace("light.hall", "light._hall"), "unsupported target"),
        (lambda text: text.replace("      state:", "      state: 'on'\n      state:"), "duplicate"),
    ],
)
async def test_rejects_unsafe_or_unsupported_proposals(proposal, history, edit, error):
    proposal["yaml"] = edit(proposal["yaml"])
    with pytest.raises(ReplayInputError, match=error):
        await shadow(proposal, replay(history)[0])


async def test_unsupported_field_is_counted_without_comparing_value(proposal, history):
    proposal["yaml"] += "      brightness_pct: 50\n"
    report = await shadow(proposal, replay(history)[0])
    assert report["coverage"]["unsupported_fields"] == 1
    assert report["sample_counts"] == {"coalesced_match": 1, "divergence": 1}


async def test_grace_does_not_promote_a_held_mismatch(proposal, history):
    history[1][1]["state"] = "off"
    history[1][1]["last_updated"] = "2026-01-15T18:01:01Z"
    del history[1][2]
    report = await shadow(proposal, replay(history)[0])
    assert report["sample_counts"] == {"within_grace": 1}


async def test_supported_numeric_trigger_with_recorder_strings(history):
    proposal = convert_automation(
        {
            "triggers": [
                {"trigger": "numeric_state", "entity_id": "binary_sensor.hall", "above": 5}
            ],
            "actions": [{"action": "light.turn_on", "target": {"entity_id": "light.hall"}}],
        },
        source_entity_id="automation.hall_lights",
    )
    for sample, value in zip(history[0], ("2", "6", "3"), strict=True):
        sample["state"] = value
    report = await shadow(proposal, replay(history)[0])
    assert report["sample_counts"] == {"coalesced_match": 1, "divergence": 1}


async def test_rejects_proposal_with_source_conditions(history):
    proposal = convert_automation(
        {"conditions": [{"condition": "state", "entity_id": "switch.hall", "state": "on"}]},
        source_entity_id="automation.hall_lights",
    )
    with pytest.raises(ReplayInputError, match="unsupported"):
        await shadow(proposal, replay(history)[0])


async def test_absolute_brightness_uses_recorded_attribute(history):
    proposal = convert_automation(
        {
            "triggers": [{"trigger": "state", "entity_id": "binary_sensor.hall", "to": "on"}],
            "actions": [
                {
                    "action": "light.turn_on",
                    "target": {"entity_id": "light.hall"},
                    "data": {"brightness": 120},
                }
            ],
        },
        source_entity_id="automation.hall_lights",
    )
    history[1][0].update(state="on", attributes={"brightness": 80})
    history[1][1]["attributes"] = {"brightness": 120}
    request, _ = capture(
        history,
        {"binary_sensor.hall": set(), "light.hall": {"brightness"}},
        datetime.fromisoformat("2026-01-15T18:00:00Z"),
        datetime.fromisoformat("2026-01-15T18:05:00Z"),
        ZoneInfo("UTC"),
    )
    report = await shadow(proposal, request)
    assert report["sample_counts"] == {
        "coalesced_match": 1,
        "preexisting": 1,
        "divergence": 1,
        "missing_observation": 1,
    }


@pytest.mark.parametrize(
    "trigger",
    [
        {"trigger": "state", "to": "on", "from": "idle"},
        {"trigger": "state", "to": "on", "not_from": "off"},
        {"trigger": "state", "to": "on", "not_to": ["unavailable", "unknown"]},
        {"trigger": "state", "to": "on", "enabled": False},
        {"trigger": "state", "to": "on", "enabled": "true"},
        {"trigger": "state", "to": "on", "enabled": 1},
        {"trigger": "numeric_state", "above": 5, "value_template": "5"},
        {"trigger": "numeric_state", "above": 5, "attribute": "brightness"},
    ],
)
async def test_shadow_refuses_trigger_options_that_converter_cannot_preserve(history, trigger):
    proposal = convert_automation(
        {
            "triggers": [{"entity_id": "binary_sensor.hall", **trigger}],
            "actions": [{"action": "light.turn_on", "target": {"entity_id": "light.hall"}}],
        },
        source_entity_id="automation.hall_lights",
    )
    assert proposal["supported"] is False
    assert proposal["yaml"] == ""
    assert proposal["starter_timeline"] == []
    assert "Unsupported trigger options" in proposal["diagnostics"][0]["message"]
    with pytest.raises(ReplayInputError, match="unsupported"):
        await shadow(proposal, replay(history)[0])


@pytest.mark.parametrize(
    "metadata",
    [{"alias": "Hall motion"}, {"enabled": True}, {"alias": "Hall motion", "enabled": True}],
)
async def test_harmless_trigger_metadata_preserves_proposal_and_shadow(proposal, history, metadata):
    annotated = convert_automation(
        {
            "id": "Hall Lights",
            "triggers": [
                {"trigger": "state", "entity_id": "binary_sensor.hall", "to": "on", **metadata}
            ],
            "actions": [{"action": "light.turn_on", "target": {"entity_id": "light.hall"}}],
        },
        source_entity_id="automation.hall_lights",
    )
    assert annotated["supported"] is True
    assert annotated["yaml"] == proposal["yaml"]
    assert annotated["starter_timeline"] == proposal["starter_timeline"]
    report = await shadow(annotated, replay(history)[0])
    assert report["sample_counts"] == {"coalesced_match": 1, "divergence": 1}
