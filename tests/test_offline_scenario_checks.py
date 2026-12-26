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
    assert report["invariant_number"] == 1
    assert report["action_count"] == 1
    assert report["action_numbers"] == [1]
    replay = tmp_path / "report.json"
    replay.write_text(json.dumps(report))
    code, reproduced = run_check(
        capsys, "camera-unsafe.yaml", "camera.json", "--replay", str(replay)
    )
    assert code == 1
    assert reproduced["action_numbers"] == report["action_numbers"]


def test_expiration_at_boundary(capsys, tmp_path):
    code, report = run_check(capsys, "expiration.yaml", "expiration.json")
    assert code == 0
    rules = tmp_path / "late.yaml"
    rules.write_text((EXAMPLES / "expiration.yaml").read_text().replace("5s", "6s"))
    code, report = run_check(capsys, rules, "expiration.json")
    assert code == 1
    assert report["elapsed_ms"] == 5000
    assert report["action_numbers"] == [3]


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
        assert report[detail] == [1]
    else:
        assert detail in report["reason"]


def test_restart_after_expiration_yields_two_action_counterexample(capsys):
    code, report = run_check(capsys, "expiration.yaml", "expiration-restart.json")
    assert code == 1
    assert report["action_count"] == 2
    assert report["action_numbers"] == [3, 4]


@pytest.mark.parametrize(
    "document",
    [
        """scenes: {one: {intent: {switch.indoor_camera: {state: 'off'}}}}
rules: [{id: rule, observe: {}, intent: {include: one}}]
""",
        """scenes:
  one: {intent: {include: [two, two]}}
  two: {intent: {include: [three, three]}}
  three: {intent: {switch.indoor_camera: {state: 'off'}}}
rules: [{id: rule, intent: {include: one}}]
""",
        '- id: nested\n  intent: {"incl\\u0075de": one}\n',
        "- id: legacy\n  emit: {scene: scene.camera}\n",
        "- &rule {id: first}\n- *rule\n",
        "- id: merged\n  <<: {scene: scene.camera}\n",
        "- id: inherited\n  extends: first\n",
    ],
)
def test_expansion_is_rejected_before_rule_loader(capsys, tmp_path, monkeypatch, document):
    def unexpected_loader(*args, **kwargs):
        pytest.fail("unsupported document reached rule loader")

    monkeypatch.setattr(scenario_checks, "load_rules_from_string", unexpected_loader)
    rules = tmp_path / "preflight.yaml"
    rules.write_text(document)
    code, report = run_check(capsys, rules)
    assert code == 2
    assert "unsupported" in report["reason"]


def test_reports_and_replay_omit_input_values(capsys, tmp_path):
    rules = tmp_path / "secrets.yaml"
    rules.write_text("""
- id: sensitive
  when: sensor.credential == "private-trigger"
  emit:
    target: switch.indoor_camera
    set: {token: "private-actual"}
""")
    checks = tmp_path / "checks.json"
    checks.write_text(
        json.dumps(
            {
                "initial": {"sensor.credential.state": "private-initial"},
                "actions": [{"states": {"sensor.credential.state": "private-trigger"}}],
                "depth": 1,
                "invariants": [
                    {
                        "id": "private-id",
                        "target": "switch.indoor_camera",
                        "expect": {"field": "token", "equals": "private-expected"},
                    }
                ],
            }
        )
    )
    code, report = run_check(capsys, rules, checks)
    assert code == 1
    assert report["action_numbers"] == [1]
    assert "private-" not in json.dumps(report)
    replay = tmp_path / "replay.json"
    replay.write_text(json.dumps(report))
    assert run_check(capsys, rules, checks, "--replay", str(replay))[0] == 1

    for invalid in (
        rules.read_text().replace('token: "private-actual"', "token: [private-invalid"),
        rules.read_text().replace("target: switch.indoor_camera", "target: private-invalid"),
        rules.read_text().replace(
            'when: sensor.credential == "private-trigger"', "when: private-invalid"
        ),
    ):
        rules.write_text(invalid)
        code, report = run_check(capsys, rules, checks)
        assert code == 2
        assert "private-" not in json.dumps(report)


@pytest.mark.parametrize(
    ("document", "diagnostic"),
    [
        (
            "- id: example\n  emit: {target: switch.indoor_camera, "
            'set: {!!merge alternate: {state: "off"}}}\n',
            "explicit YAML tags",
        ),
        ("- id: !!timestamp private-invalid\n", "explicit YAML tags"),
        ("- id: 2026-02-31\n", "implicit YAML timestamps"),
        ("- 2026-02-31: example\n", "implicit YAML timestamps"),
    ],
)
def test_yaml_tags_and_timestamps_rejected_before_construction(
    capsys, tmp_path, monkeypatch, document, diagnostic
):
    def unexpected_loader(*args, **kwargs):
        pytest.fail("unsupported YAML reached rule loader")

    monkeypatch.setattr(scenario_checks, "load_rules_from_string", unexpected_loader)
    rules = tmp_path / "unsupported.yaml"
    rules.write_text(document)
    code, report = run_check(capsys, rules)
    assert code == 2
    assert report["status"] == "invalid"
    assert diagnostic in report["reason"]
    assert "private-invalid" not in report["reason"]
    assert "2026-02-31" not in report["reason"]
