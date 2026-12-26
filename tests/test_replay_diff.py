"""Regression tests for the standalone offline comparison."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from tools.replay_diff import replay

EXAMPLES = Path(__file__).resolve().parents[1] / "tools/replay_diff_examples"


async def test_real_simulator_alignment_and_withdrawals(tmp_path):
    baseline = EXAMPLES / "baseline.yaml"
    candidate = tmp_path / "empty.yaml"
    candidate.write_text("rules: []\n")
    request = json.loads((EXAMPLES / "capture.json").read_text())
    # The light reports on after the first command, before the baseline withdraws.
    request["timeline"][2]["actual"] = {"light.hall": {"state": "on"}}
    start = "2026-01-15T19:00:00+01:00"
    report = await replay(request, baseline, candidate, start)
    assert report == await replay(request, baseline, candidate, start)
    activation, release = report["differences"]
    assert activation["at"] == {
        "step": 1,
        "elapsed_ms": 1000,
        "utc": "2026-01-15T18:00:01.000+00:00",
    }
    assert {row["field"] for row in activation["desired_fields"]} == {"state", "brightness"}
    assert activation["call_counts"]["reconciliation_attempts"] == {"baseline": 1, "candidate": 0}
    assert {row["field"] for row in release["desired_field_withdrawals"]} == {"state", "brightness"}
    assert release["reconciliation_withdrawals"] == [
        {
            "target": "light.hall",
            "event": "service_applied",
            "baseline": 1,
            "candidate": 0,
            "same_count_plan_changed": False,
        }
    ]
    assert report["changed_intervals"] == [
        {"first_changed": activation["at"], "last_changed": release["at"], "next_unchanged": None}
    ]


async def test_missing_recorded_fields_and_feedback():
    rules = EXAMPLES / "baseline.yaml"
    timeline = [
        {},
        {"states": {"binary_sensor.hall_motion.state": "on"}},
        {"states": {"binary_sensor.hall_motion.state": "off"}},
    ]
    report = await replay({"timeline": timeline}, rules, rules, None)
    assert report["differences"] == []
    coverage = report["coverage"]["baseline"]
    assert coverage["static_fields_recorded_at_first_step"] == 0
    assert coverage["static_fields_recorded_later_only"] == 1
    assert coverage["projected_targets_without_any_actual"] == ["light.hall"]


async def test_reconciler_reports_drift_override(tmp_path):
    baseline = EXAMPLES / "baseline.yaml"
    candidate = tmp_path / "empty.yaml"
    candidate.write_text("rules: []\n")
    request = {
        "reconciliation": {"drift_confirmation_ms": 0, "drift_transition_grace_ms": 0},
        "timeline": [
            {
                "states": {"binary_sensor.hall_motion.state": "on"},
                "actual": {"light.hall": {"state": "on", "attributes": {"brightness": 180}}},
            },
            {
                "advance_ms": 1000,
                "actual": {"light.hall": {"state": "off", "user_id": "private-user"}},
            },
        ],
    }
    report = await replay(request, baseline, candidate, None)
    assert report["differences"][-1]["overrides"][0]["target"] == "light.hall"
    assert "private-user" not in json.dumps(report)


@pytest.mark.parametrize(
    ("contents", "message"),
    [
        ("rules: &rules [*rules]", "aliases and anchors"),
        ("scenes: {a: {intent: {include: [a, a]}}}", "scene definitions"),
        ('rules: [{reason: "{{ range(100000) | random }}"}]', "templates"),
    ],
)
async def test_refuses_unbounded_or_nondeterministic_rules(tmp_path, contents, message):
    rules = tmp_path / "rules.yaml"
    rules.write_text(contents)
    with pytest.raises(ValueError, match=message):
        await replay({"timeline": [{}]}, rules, rules, None)


def test_cli_json_payload_minimization_and_repeatability():
    args = [
        sys.executable,
        "-m",
        "tools.replay_diff",
        *(str(EXAMPLES / name) for name in ("capture.json", "baseline.yaml", "candidate.yaml")),
        "--format",
        "json",
    ]
    output = subprocess.check_output(args, text=True)
    assert output == subprocess.check_output(args, text=True)
    report = json.loads(output)
    assert report["differences"][0]["desired_fields"] == [
        {"target": "light.hall", "field": "brightness", "change": "value_changed"}
    ]
    assert report["changed_intervals"][0]["next_unchanged"] == {"step": 2, "elapsed_ms": 3000}
    assert "180" not in output


async def test_withdrawal_plan_change_at_equal_call_count(tmp_path):
    rules = (EXAMPLES / "baseline.yaml").read_text()
    baseline, candidate = tmp_path / "baseline.yaml", tmp_path / "candidate.yaml"
    baseline.write_text(rules.replace("withdraw: {state: 'off'}", "withdraw: {brightness: 41}"))
    candidate.write_text(rules.replace("withdraw: {state: 'off'}", "withdraw: {brightness: 82}"))
    request = json.loads((EXAMPLES / "capture.json").read_text())
    request["timeline"][2]["actual"] = {"light.hall": {"state": "on"}}
    report = await replay(request, baseline, candidate, None)
    (comparison,) = report["differences"]
    assert comparison["at"]["step"] == 2
    assert comparison["call_counts"] == {}
    assert comparison["reconciliation_withdrawals"][0]["same_count_plan_changed"]


@pytest.mark.parametrize(
    ("samples", "comparable", "inferred"),
    [(["off"], False, False), (["off", "off"], True, False), (["off", "on"], True, True)],
)
async def test_pulse_coverage_requires_comparable_updates(tmp_path, samples, comparable, inferred):
    rules = tmp_path / "rules.yaml"
    contents = (EXAMPLES / "baseline.yaml").read_text()
    rules.write_text(
        contents.replace("binary_sensor.hall_motion == 'on'", "binary_sensor.hall_motion.changed")
    )
    request = {
        "timeline": [{"states": {"binary_sensor.hall_motion.state": sample}} for sample in samples]
    }
    row = (await replay(request, rules, rules, None))["coverage"]["baseline"]
    pulse = ["binary_sensor.hall_motion.changed"]
    assert row["comparable_change_pulse_fields"] == (pulse if comparable else [])
    assert row["inferred_change_pulse_fields"] == (pulse if inferred else [])
    assert row["static_fields_never_recorded"] == ([] if comparable else pulse)


@pytest.mark.parametrize(
    "contents",
    ["rules: [{id: !!timestamp private-invalid}]", "rules: [{id: 2026-99-99}]"],
)
def test_cli_rejects_yaml_timestamps_without_traceback(tmp_path, contents):
    rules = tmp_path / "rules.yaml"
    rules.write_text(contents)
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "tools.replay_diff",
            str(EXAMPLES / "capture.json"),
            str(rules),
            str(EXAMPLES / "candidate.yaml"),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 2
    assert "unsupported" in result.stderr
    assert str(tmp_path) not in result.stderr
    assert "Traceback" not in result.stderr
    assert "private-invalid" not in result.stderr
    assert result.stdout == ""
