import io
import json
from pathlib import Path
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest

from intentional.engine import Engine
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string
from tools import replay_capture as replay

EXAMPLES = Path(__file__).resolve().parents[1] / "tools/replay_capture_examples"
ENTITY = "binary_sensor.hall_motion"
START = replay.instant("2026-01-15T18:00:00Z")
END = replay.instant("2026-01-15T18:05:00Z")
ZONE = ZoneInfo("Europe/Berlin")


async def test_fixture_runs_with_local_engine():
    with (EXAMPLES / "history.json").open("rb") as stream:
        history = replay.read_history(stream)
    result, missing = replay.capture(history, {ENTITY: set()}, START, END, ZONE)
    timeline = result["timeline"]
    assert missing == 0
    assert [step["advance_ms"] for step in timeline] == [0, 60_000, 120_000, 120_000]
    assert [step["time_of_day"] for step in timeline] == ["19:00", "19:01", "19:03", "19:05"]
    engine = Engine(clock_fn=lambda: 1768500000000)
    engine.load_rules(load_rules_from_string((EXAMPLES / "rules.yaml").read_text()))
    steps = await simulate_timeline(engine, timeline)
    assert not steps[0]["calls"]
    assert steps[1]["calls"][0]["service"] == "turn_on"
    assert steps[1]["calls"][0]["data"]["entity_id"] == "light.hall"


def test_minimization_missing_baseline_and_attribute_removal():
    history = [
        [
            {
                "entity_id": ENTITY,
                "last_updated": "2026-01-15T18:02:00Z",
                "state": "off",
            },
            {
                "entity_id": ENTITY,
                "last_updated": "2026-01-15T18:01:00Z",
                "state": "on",
                "attributes": {"level": 12, "secret": "private-value"},
                "context": {"user_id": "private-user"},
            },
            {"entity_id": "sensor.unselected", "state": "private-state"},
        ]
    ]
    with pytest.raises(replay.CaptureError, match="lack a start snapshot"):
        replay.capture(history, {ENTITY: {"level"}}, START, END, ZONE)
    result, missing = replay.capture(
        history, {ENTITY: {"level"}}, START, END, ZONE, allow_missing=True
    )
    timeline = result["timeline"]
    assert missing == 1
    assert timeline[0]["actual"] == {}
    assert timeline[1]["states"][f"{ENTITY}.level"] == 12
    assert timeline[2]["states"][f"{ENTITY}.level"] is None
    assert timeline[2]["actual"][ENTITY]["attributes"] == {}
    assert "private" not in json.dumps(result)


def test_offline_capture_still_validates_baseline_values():
    history = [
        [
            {
                "entity_id": ENTITY,
                "state": "on",
                "last_updated": START.isoformat(),
                "attributes": {"value": {"nested": True}},
            }
        ]
    ]
    with pytest.raises(replay.CaptureError, match="bounded JSON scalars"):
        replay.capture(history, {ENTITY: {"value"}}, START, END, ZONE)


def test_dst_fall_back_preserves_elapsed_time():
    start = replay.instant("2026-10-25T02:55:00+02:00")
    end = replay.instant("2026-10-25T02:05:00+01:00")
    result, _ = replay.capture([], {ENTITY: set()}, start, end, ZONE, allow_missing=True)
    assert [(s["time_of_day"], s["advance_ms"]) for s in result["timeline"]] == [
        ("02:55", 0),
        ("02:05", 600_000),
    ]


@pytest.mark.parametrize("status", [200, 302])
def test_fetch_gets_and_never_follows_redirects(monkeypatch, status):
    factory = MagicMock()
    connection = factory.return_value
    response = connection.getresponse.return_value.__enter__.return_value
    response.status = status
    response.read.return_value = b"[]"
    monkeypatch.setattr(replay.http.client, "HTTPSConnection", factory)
    environment = {"HASS_URL": "https://ha.example:8123/", "HASS_TOKEN": "fixture-token"}
    if status == 200:
        assert replay.fetch_history(START, END, {ENTITY: set()}, environment=environment) == []
        assert response.read.call_count == 2
        response.read.assert_called_with(replay.MAX_BYTES + 1)
    else:
        with pytest.raises(replay.CaptureError, match="HTTP 302"):
            replay.fetch_history(START, END, {ENTITY: set()}, environment=environment)
        response.read.assert_not_called()
    count = 2 if status == 200 else 1
    assert factory.call_count == connection.request.call_count == count
    factory.assert_called_with("ha.example", 8123, timeout=15)
    method, path = connection.request.call_args_list[0].args
    assert method == "GET"
    assert path.startswith("/api/history/period/2026-01-15T18%3A00%3A00%2B00%3A00?")
    assert f"filter_entity_id={ENTITY}" in path
    assert "end_time=" in path and "no_attributes=1" in path
    assert connection.request.call_args.kwargs["headers"] == {
        "Authorization": "Bearer fixture-token"
    }
    assert connection.close.call_count == count


def test_input_limits_hide_source_values(monkeypatch):
    monkeypatch.setattr(replay, "MAX_BYTES", 8)
    with pytest.raises(replay.CaptureError, match="input limit"):
        replay.read_history(io.BytesIO(b"private-input"))
    with pytest.raises(replay.CaptureError, match="valid JSON") as error:
        replay.read_history(io.BytesIO(b"private"))
    assert "private" not in str(error.value)


def test_timeline_limit_is_enforced():
    from datetime import timedelta

    history = [
        [
            {
                "entity_id": ENTITY,
                "state": "on" if index % 2 else "off",
                "last_updated": (START + timedelta(milliseconds=index)).isoformat(),
            }
            for index in range(500)
        ]
    ]
    with pytest.raises(ValueError, match="at most 500 steps"):
        replay.capture(history, {ENTITY: set()}, START, END, ZONE)


@pytest.mark.parametrize(
    "seed, has_prior", [("on", True), ("on", False), ("unavailable", True), (None, False)]
)
def test_fetch_recorder_boundaries_and_partial_coverage(monkeypatch, seed, has_prior):
    from datetime import timedelta
    from urllib.parse import parse_qs, unquote, urlsplit

    tick = timedelta(microseconds=1)
    light = "light.hall"
    allowlist = {light: {"brightness"}, ENTITY: set()}
    connection = MagicMock()
    monkeypatch.setattr(replay.http.client, "HTTPSConnection", MagicMock(return_value=connection))
    response = connection.getresponse.return_value.__enter__.return_value
    response.status = 200
    recorded = {
        light: [
            (START - tick, "on", {"nested": True}),
            (START + tick, "on", 96),
            (END, "off", 0),
            (END + tick, "on", 255),
        ],
        ENTITY: [(START + tick, "off", 0)],
    }
    if not has_prior:
        recorded[light].pop(0)
    if seed is not None:
        recorded[light].insert(int(has_prior), (START, seed, 32))

    def recorder_payload(_limit):
        path = urlsplit(connection.request.call_args.args[1])
        query_start = replay.instant(unquote(path.path.rsplit("/", 1)[1]))
        query = parse_qs(path.query)
        exclusive_end = replay.instant(query["end_time"][0])
        assert query["filter_entity_id"] == [f"{ENTITY},{light}"]
        assert query["significant_changes_only"] == ["0"]
        assert "no_attributes" not in query
        if connection.request.call_count == 1:
            assert (query_start, exclusive_end) == (START, END + tick)
        else:
            assert (query_start, exclusive_end) == (START + tick, START + 2 * tick)
        series = []
        for entity, rows in recorded.items():
            prior = [(query_start, state, level) for at, state, level in rows if at < query_start]
            selected = prior[-1:] + [row for row in rows if query_start < row[0] < exclusive_end]
            series.append(
                [
                    {
                        "entity_id": entity,
                        "state": state,
                        "last_updated": at.isoformat(),
                        "attributes": {"brightness": level},
                    }
                    for at, state, level in selected
                ]
            )
        return json.dumps(series).encode()

    response.read.side_effect = recorder_payload
    history = replay.fetch_history(
        START,
        END,
        allowlist,
        environment={"HASS_URL": "https://ha.example", "HASS_TOKEN": "fixture-token"},
    )
    with pytest.raises(replay.CaptureError, match="lack a start snapshot"):
        replay.capture(history, allowlist, START, END, ZONE)
    result, missing = replay.capture(history, allowlist, START, END, ZONE, allow_missing=True)
    first, after_start, last = result["timeline"]
    assert missing == (2 if seed is None else 1)
    assert ENTITY not in first["actual"]
    if seed is None:
        assert first["actual"] == {}
    else:
        assert first["actual"][light]["state"] == seed
        if seed == "unavailable":
            assert first["states"] == {f"{light}.availability": seed}
        else:
            assert first["states"][f"{light}.brightness"] == 32
    assert after_start["advance_ms"] == 0
    assert after_start["states"][f"{light}.brightness"] == 96
    assert after_start["actual"][ENTITY]["state"] == "off"
    assert last["states"][f"{light}.brightness"] == 0
    assert last["advance_ms"] == 300_000


@pytest.mark.parametrize("payloads", [[b" " * 9], [b"[]", b" " * 9]])
def test_fetch_bounds_each_response(monkeypatch, payloads):
    monkeypatch.setattr(replay, "MAX_BYTES", 8)
    factory = MagicMock()
    connection = factory.return_value
    response = connection.getresponse.return_value.__enter__.return_value
    response.status = 200
    response.read.side_effect = payloads
    monkeypatch.setattr(replay.http.client, "HTTPSConnection", factory)
    with pytest.raises(replay.CaptureError, match="input limit"):
        replay.fetch_history(
            START,
            END,
            {ENTITY: set()},
            environment={"HASS_URL": "https://ha.example", "HASS_TOKEN": "fixture-token"},
        )
    assert connection.close.call_count == len(payloads)


@pytest.mark.parametrize("availability", ["unknown", "unavailable"])
@pytest.mark.parametrize("at_start", [False, True])
async def test_replay_preserves_observations_during_unavailability(availability, at_start):
    from datetime import timedelta
    from types import SimpleNamespace

    from intentional.ha_adapter import sync_state_object_into_engine

    entity = "light.hall"
    history = [
        [
            {
                "entity_id": entity,
                "state": "on",
                "attributes": {"brightness": 96},
                "last_updated": (START - timedelta(minutes=1)).isoformat(),
            },
            {
                "entity_id": entity,
                "state": availability,
                "last_updated": (START if at_start else END).isoformat(),
            },
        ]
    ]
    result, _ = replay.capture(history, {entity: {"brightness"}}, START, END, ZONE)
    timeline = result["timeline"]
    step = timeline[0 if at_start else -1]
    assert step["actual"][entity]["state"] == availability
    if not at_start:
        assert step["states"] == {f"{entity}.availability": availability}

    expected = Engine(clock_fn=lambda: 0)
    for row in history[0]:
        sync_state_object_into_engine(
            expected,
            SimpleNamespace(
                entity_id=entity, state=row["state"], attributes=row.get("attributes", {})
            ),
        )
    engine = Engine(clock_fn=lambda: 0)
    await simulate_timeline(engine, timeline)
    assert engine.state == expected.state
