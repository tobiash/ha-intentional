import json
import subprocess
import sys
from datetime import timedelta
from zoneinfo import ZoneInfo

import pytest

from intentional.engine import Engine
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string
from tools import preference_learning as learning
from tools import replay_capture

LIGHT = "light.office"
CONTEXT = "input_boolean.reading"
ZONE = ZoneInfo("Europe/Berlin")


def exports(*, end_levels=(80, 83, 85), issue=None):
    start = replay_capture.instant("2026-01-15T20:55:00Z")
    history = []
    events = []
    for day, level in enumerate(end_levels):
        baseline = start + timedelta(days=day)
        change = baseline + timedelta(minutes=10)
        history.extend(
            [
                {
                    "entity_id": LIGHT,
                    "last_updated": baseline.isoformat(),
                    "state": "on",
                    "attributes": {"brightness": 180},
                },
                {
                    "entity_id": LIGHT,
                    "last_updated": change.isoformat(),
                    "state": "on",
                    "attributes": {"brightness": level},
                },
            ]
        )
        at = learning.start_ms(change.isoformat())
        events.append(
            {"target": LIGHT, "timestamp_ms": at, "kind": "manual_override", "source": "manual"}
        )
    if issue == "nearby":
        events.append({**events[-1], "timestamp_ms": at + 100})
    elif issue == "service":
        events.append({**events[-1], "kind": "service_applied", "source": "rule"})
    elif issue == "noise":
        history.append(
            {
                **history[-1],
                "last_updated": (change + timedelta(seconds=1)).isoformat(),
                "attributes": {"brightness": 70},
            }
        )
    elif issue == "edge":
        events[-1]["timestamp_ms"] = learning.start_ms(start.isoformat())
    elif issue == "clock":
        events[-1]["timestamp_ms"] += 5000
    elif issue == "missing":
        history[-1]["attributes"] = {}
    elif issue == "off":
        history[-1]["state"] = "off"
    elif issue == "no override":
        events[-1]["kind"] = "cause_changed"
    context = [{"entity_id": CONTEXT, "last_updated": start.isoformat(), "state": "on"}]
    if issue == "context change":
        context.append({**context[0], "last_updated": change.isoformat(), "state": "off"})
    timeline, _ = replay_capture.capture(
        [history, context],
        {LIGHT: {"brightness"}, CONTEXT: set()},
        start,
        start + timedelta(days=3),
        ZONE,
    )
    # Repeated export rows and unrelated entity records supply no extra evidence.
    events += [events[0], {**events[0], "target": "light.other"}]
    return start.isoformat(), {"events": events}, timeline


@pytest.mark.parametrize(
    ("issue", "levels"),
    [
        ("nearby", (80, 83, 85)),
        ("service", (80, 83, 85)),
        ("noise", (80, 83, 85)),
        ("edge", (80, 83, 85)),
        ("clock", (80, 83, 85)),
        ("missing", (80, 83, 85)),
        ("off", (80, 83, 85)),
        ("no override", (80, 83, 85)),
        ("context change", (80, 83, 85)),
        (None, (80, 83, 110)),
        (None, (80, 83)),
    ],
)
def test_abstains(issue, levels):
    start, events, timeline = exports(end_levels=levels, issue=issue)
    capture = learning.Capture(learning.start_ms(start), timeline, {LIGHT, CONTEXT}, ZONE)
    context = (CONTEXT, "on")
    results = learning.analyze(events, [capture], {LIGHT}, ZONE, context)
    report, draft = learning.review({LIGHT}, *results, ZONE, context)
    assert "abstain" in report
    assert draft["rules"] == []


async def test_cli_roundtrip(tmp_path):
    start, events, timeline = exports()
    inputs = []
    for name, document in (("events", events), ("timeline", timeline)):
        path = tmp_path / f"{name}.json"
        path.write_text(json.dumps(document))
        inputs.append(str(path))
    invocation = [
        sys.executable,
        "tools/preference_learning.py",
        "--events",
        inputs[0],
        "--capture",
        start,
        inputs[1],
        "--target",
        LIGHT,
        "--timezone",
        ZONE.key,
        "--context",
        f"{CONTEXT}=on",
        "--draft",
    ]
    completed = subprocess.run(invocation, check=True, capture_output=True, text=True)
    assert "3 sessions on 3 days" in completed.stderr
    assert "34%" in completed.stderr
    assert "21:00–00:00" in completed.stderr
    assert "light.other" not in completed.stderr + completed.stdout
    invocation[invocation.index("--timezone") + 1] = "UTC"
    mismatch = subprocess.run(invocation, check=False, capture_output=True, text=True)
    assert mismatch.returncode == 2
    assert "Capture clock disagrees with START and --timezone" in mismatch.stderr
    assert mismatch.stdout == ""
    document = json.loads(completed.stdout)
    document["rules"].append(
        {
            "id": "existing",
            "while": {"time_of_day": {"gte": "00:00"}},
            "intent": {LIGHT: {"state": "on", "brightness_pct": 70}},
        }
    )
    engine = Engine(clock_fn=lambda: 1768500000000)
    engine.load_rules(load_rules_from_string(json.dumps(document)))
    steps = await simulate_timeline(
        engine,
        [
            {"time_of_day": "20:59", "states": {f"{CONTEXT}.state": "on"}},
            {"advance_ms": 60000, "time_of_day": "21:00"},
            {"advance_ms": 60000, "time_of_day": "21:01", "states": {f"{CONTEXT}.state": "off"}},
            {"advance_ms": 60000, "time_of_day": "21:02", "states": {f"{CONTEXT}.state": "on"}},
            {"advance_ms": 178 * 60000, "time_of_day": "00:00"},
        ],
    )
    assert [step["calls"][0]["data"]["brightness_pct"] for step in steps] == [70, 34, 70, 34, 70]


def test_requires_offset_and_disjoint_captures():
    with pytest.raises(ValueError, match="requires an offset"):
        learning.start_ms("2026-01-15T20:55:00")
    start, events, timeline = exports()
    capture = learning.Capture(learning.start_ms(start), timeline, {LIGHT}, ZONE)
    with pytest.raises(ValueError, match="must not overlap"):
        learning.analyze(events, [capture, capture], {LIGHT}, ZONE, None)


def test_three_sessions_on_a_single_local_date_do_not_qualify():
    start, document, timeline = exports()
    # Split the three replay sessions into disjoint captures, one hour apart
    # inside the same local bucket.
    steps = timeline["timeline"]
    first = learning.start_ms(start) + 10 * learning.MINUTE
    captures = [
        learning.Capture(
            first + hour * 60 * learning.MINUTE,
            {
                "timeline": [
                    {"actual": steps[2 * hour]["actual"], "advance_ms": 0},
                    {"actual": steps[2 * hour + 1]["actual"], "advance_ms": 600000},
                    {"advance_ms": learning.MINUTE, "actual": {}},
                ]
            },
            {LIGHT},
            ZoneInfo("UTC"),
        )
        for hour in range(3)
    ]
    events = [
        {**event, "timestamp_ms": capture.start + 10 * learning.MINUTE}
        for event, capture in zip(document["events"][:3], captures, strict=True)
    ]
    zone = ZoneInfo("UTC")
    results = learning.analyze(events, captures, {LIGHT}, zone, None)
    report, draft = learning.review({LIGHT}, *results, zone, None)
    assert "3 qualifying sessions on 1 day" in report
    assert draft["rules"] == []


def test_submillisecond_capture_collisions_only_block_affected_evidence():
    start = replay_capture.instant("2026-01-15T20:55:00Z")
    change = start + timedelta(minutes=10)
    history = [
        {
            "entity_id": LIGHT,
            "state": "on",
            "last_updated": at.isoformat(),
            "attributes": {"brightness": level},
        }
        for at, level in [
            (start, 180),
            (change + timedelta(microseconds=1), 95),
            (change + timedelta(microseconds=900), 82),
            (change + timedelta(hours=1, minutes=-1), 180),
            (change + timedelta(hours=1), 82),
        ]
    ]
    timeline, _ = replay_capture.capture(
        [history],
        {LIGHT: {"brightness"}},
        start,
        change + timedelta(hours=1, minutes=1),
        ZONE,
    )
    assert [step["advance_ms"] for step in timeline["timeline"]][:3] == [0, 600000, 0]
    capture = learning.Capture(learning.start_ms(start.isoformat()), timeline, {LIGHT}, ZONE)
    at = learning.start_ms(change.isoformat())
    assert learning.evidence(capture, LIGHT, at, None) == ("missing or invalid brightness", None)
    assert learning.evidence(capture, LIGHT, at + 60 * learning.MINUTE, None) == (None, (180, 82))
