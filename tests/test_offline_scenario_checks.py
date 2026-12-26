"""Regression tests for the standalone bounded verifier."""

import json
from pathlib import Path

import pytest

from tools import scenario_checks

EXAMPLES = Path(__file__).resolve().parents[1] / "examples" / "scenario-checks"


def run_check(capsys, rules="camera.yaml", checks="camera.json", *extra):
    code = scenario_checks.main([str(EXAMPLES / rules), str(EXAMPLES / checks), *extra])
    return code, json.loads(capsys.readouterr().out)


def test_camera_search_and_shortest_replay(capsys, tmp_path):
    code, report = run_check(capsys)
    assert code == 0
    assert report["status"] == "checked within bounds"
    assert report["timelines_simulated"] == 85

    code, report = run_check(capsys, "camera-unsafe.yaml")
    assert code == 1
    assert report["invariant"] == "camera-off-when-occupied"
    assert report["action_count"] == 1
    assert report["timeline"] == [
        {"states": {"binary_sensor.home_occupied.state": "off"}},
        {"states": {"binary_sensor.home_occupied.state": "on"}},
    ]
    replay = tmp_path / "report.json"
    replay.write_text(json.dumps(report))
    code, reproduced = run_check(
        capsys, "camera-unsafe.yaml", "camera.json", "--replay", str(replay)
    )
    assert code == 1
    assert reproduced["timeline"] == report["timeline"]
    assert reproduced["actual"] == "on"


def test_expiration_at_boundary(capsys, tmp_path):
    code, report = run_check(capsys, "expiration.yaml", "expiration.json")
    assert code == 0
    rules = tmp_path / "late.yaml"
    rules.write_text((EXAMPLES / "expiration.yaml").read_text().replace("5s", "6s"))
    code, report = run_check(capsys, rules, "expiration.json")
    assert code == 1
    assert report["elapsed_ms"] == 5000
    assert report["timeline"][-1] == {"advance_ms": 5000}


def test_budget_does_not_report_success(capsys, monkeypatch):
    monkeypatch.setattr(scenario_checks, "MAX_REPLAYED_STEPS", 4)
    code, report = run_check(capsys)
    assert code == 3
    assert report["simulation_steps"] == 3
    assert report["reason"] == "simulation step budget exhausted"


@pytest.mark.parametrize(
    ("case", "code", "detail"),
    [
        ("vacuous", 3, "unreached_invariants"),
        ("missing_field", 3, "missing_values"),
        ("missing_sensor", 2, "needs initial state"),
        ("unknown_sensor", 2, "known scalar"),
        ("unsupported", 2, "optional"),
        ("unknown_target", 2, "unknown target"),
        ("template", 2, "templates are unsupported"),
    ],
)
def test_incomplete_or_invalid_specs(capsys, tmp_path, case, code, detail):
    spec = json.loads((EXAMPLES / "camera.json").read_text())
    rule_text = (EXAMPLES / "camera.yaml").read_text()
    invariant = spec["invariants"][0]
    if case == "vacuous":
        invariant["when"]["binary_sensor.home_occupied.state"] = "never"
    elif case == "missing_field":
        invariant["expect"]["field"] = "brightness"
    elif case == "missing_sensor":
        rule_text = rule_text.replace("binary_sensor.home_occupied", "binary_sensor.unmodeled")
    elif case == "unknown_sensor":
        spec["initial"]["binary_sensor.home_occupied.state"] = "unknown"
    elif case == "unsupported":
        invariant["expect"]["eval"] = "false"
    elif case == "unknown_target":
        invariant["target"] = "switch.typo"
    elif case == "template":
        rule_text = rule_text.replace('state: "off"', r'state: "\u007b\u007b 1 }}"')
    rules = tmp_path / "rules.yaml"
    rules.write_text(rule_text)
    checks = tmp_path / "checks.json"
    checks.write_text(json.dumps(spec))
    actual_code, report = run_check(capsys, rules, checks)
    assert actual_code == code
    if code == 3:
        assert report[detail] == ["camera-off-when-occupied"]
    else:
        assert detail in report["reason"]


def test_restart_after_expiration_yields_two_action_counterexample(capsys):
    code, report = run_check(capsys, "expiration.yaml", "expiration-restart.json")
    assert code == 1
    assert report["action_count"] == 2
    assert report["timeline"][1:] == [{"advance_ms": 5000}, {"restart": True}]
