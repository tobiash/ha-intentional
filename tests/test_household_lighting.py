from pathlib import Path

import pytest
import yaml

from intentional.engine import Engine
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string
from tools.household_lighting import CheckInputError, decision, plan, read_json


@pytest.fixture
def spec():
    return read_json(Path(__file__).parents[1] / "examples/household-lighting.json")


async def test_shared_personal_expiry_and_withdrawal(spec):
    draft, review = await plan(spec)
    assert "maple" not in draft and "birch" not in draft
    assert {light for rule in yaml.safe_load(draft)["rules"] for light in rule["intent"]} == {
        "light.den_ceiling",
        "light.den_reading_lamp",
    }
    assert review["zones"]["shared"]["baseline"] == 40
    preview = review["simulation"]
    assert review["zones"]["reading_chair"]["override"]["preview_brightness"] == 55
    assert "light.den_reading_lamp" not in preview["timer active"]
    assert "light.den_reading_lamp" not in preview["timer active again"]
    assert "brightness_pct: 55" not in draft
    assert preview["timer idle"]["light.den_reading_lamp"]["brightness_pct"] == 70
    assert "light.den_reading_lamp" not in preview["timer paused"]
    assert preview["context ended"] == {}
    assert preview["input_boolean.den_guest.state unavailable"] == {}
    spec["now"] = spec["override"]["expires"]
    draft, review = await plan(spec)
    assert "Expired" in review["zones"]["reading_chair"]["override"]
    assert "light.den_reading_lamp" not in review["simulation"]["timer active"]


async def test_conflicting_sleep_and_guest_abstain_even_on_override(spec):
    spec["context"]["guest"]["active"] = True
    spec["zones"]["reading_chair"]["sleep"] = [0, 40]
    spec["zones"]["reading_chair"]["guest"] = [50, 60]
    draft, review = await plan(spec)
    assert "light.den_reading_lamp" not in draft
    assert review["zones"]["reading_chair"]["baseline"] is None
    assert "do not intersect" in review["zones"]["reading_chair"]["reason"]


async def test_guest_hard_off_without_profile(spec):
    spec["context"]["guest"]["active"] = True
    spec["zones"]["shared"].update(participants=[], bounds=[0, 100], guest=[0, 0])
    _, review = await plan(spec)
    assert review["simulation"]["timer idle"]["light.den_ceiling"] == {"state": "off"}


@pytest.mark.parametrize("kind", ["consent", "unknown", "overlap"])
async def test_invalid_assignments_rejected(spec, kind):
    if kind == "consent":
        spec["profiles"]["maple"]["opt_in"] = False
    elif kind == "unknown":
        spec["zones"]["shared"]["participants"].append("unknown_alias")
    else:
        spec["zones"]["shared"]["lights"] = spec["zones"]["reading_chair"]["lights"]
    with pytest.raises(CheckInputError):
        await plan(spec)


def test_fairness_tie_and_abstention():
    assert decision({"zone": (0, 100)}, [20, 71])[0] == 45
    assert decision({"zone": (0, 100)}, [71, 50, 20])[0] == 46
    assert decision({"zone": (0, 100)}, [])[0] is None


async def test_sleep_mode_drafts_can_coexist(spec):
    asleep, _ = await plan(spec)
    spec["context"]["sleep"]["active"] = False
    awake, _ = await plan(spec)
    rules = load_rules_from_string(
        yaml.safe_dump(
            {
                "rules": yaml.safe_load(asleep)["rules"] + yaml.safe_load(awake)["rules"],
            }
        )
    )
    engine = Engine(clock_fn=lambda: 1_000)
    engine.load_rules(rules, target_policies=rules.target_policies)
    steps = await simulate_timeline(
        engine,
        [
            {
                "states": {
                    "input_boolean.den_occupied_session.state": "on",
                    "input_select.den_activity.state": "reading",
                    "input_boolean.den_sleep.state": "on",
                    "input_boolean.den_guest.state": "off",
                    "timer.den_reading_override.state": "idle",
                }
            },
            {"states": {"input_boolean.den_sleep.state": "off"}},
        ],
    )
    levels = [
        item["value"]["brightness_pct"]
        for step in steps
        for item in step["resolved_targets"]
        if item["target"] == "light.den_ceiling"
    ]
    assert levels == [40, 45]


async def test_ha_object_ids(spec):
    spec["zones"]["shared"]["lights"] = ["light.1_ceiling"]
    spec["context"]["occupied"] = "input_boolean.1_occupied"
    spec["context"]["sleep"]["helper"] = "input_boolean.true"
    spec["override"]["timer"] = "timer.1_override"
    await plan(spec)
    for invalid in ("light._ceiling", "light.ceiling_", "light.Ceiling", "light.1__ceiling"):
        spec["zones"]["shared"]["lights"] = [invalid]
        with pytest.raises(CheckInputError, match="invalid light entity"):
            await plan(spec)

    spec["zones"]["shared"]["lights"] = ["light.1_ceiling"]
    spec["context"]["occupied"] = "input_boolean.1__occupied"
    with pytest.raises(CheckInputError, match="invalid helper entity"):
        await plan(spec)
    spec["context"]["occupied"] = "input_boolean.1_occupied"
    spec["override"]["timer"] = "timer.1__override"
    with pytest.raises(CheckInputError, match="invalid override timer"):
        await plan(spec)
