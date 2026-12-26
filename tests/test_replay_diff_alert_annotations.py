"""Regression coverage for replay's opt-in alert annotation omission."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from tools.replay_diff import ReplayInputError, load_engine, replay

RULES = """\
- id: freezer
  while: {sensor.freezer: {gt: -10}}
  alert:
    name: FreezerWarm
    severity: warning
    annotations:
      summary: >-
        Private annotation
        {{ range(999999999) | list }}
      description: |+
        {% for x in range(999999999) %}{{ x }}{% endfor %}

---
rules:
  - id: motion
    when: binary_sensor.hall_motion == 'on'
    emit:
      target: light.hall
      set: {state: 'on', brightness: 180}
    alert:
      - name: Motion
        severity: info
        annotations: {summary: 'Literal private annotation'}
      - name: MotionAgain
        severity: info
        annotations: {summary: "{# private comment #} Motion"}
"""

REQUEST = {
    "timeline": [{"states": {"sensor.freezer.state": -5, "binary_sensor.hall_motion.state": "on"}}]
}


async def test_multi_document_replay(tmp_path):
    baseline, candidate = tmp_path / "baseline.yaml", tmp_path / "candidate.yaml"
    baseline.write_text(RULES)
    candidate.write_text(RULES.replace("brightness: 180", "brightness: 100"))
    with pytest.raises(ReplayInputError, match="templates"):
        await replay(REQUEST, baseline, candidate, None)

    report = await replay(REQUEST, baseline, candidate, None, omit_alert_annotations=True)
    assert report["omitted_alert_annotations"] == {"baseline": 4, "candidate": 4}
    assert report["differences"][0]["desired_fields"] == [
        {"target": "light.hall", "field": "brightness", "change": "value_changed"}
    ]
    assert "private" not in json.dumps(report).lower()
    unchanged = await replay(REQUEST, baseline, baseline, None, omit_alert_annotations=True)
    assert unchanged["differences"] == []
    engine, _ = load_engine(baseline, 0, omit_alert_annotations=True)
    for rule in engine.loaded_rules():
        for alert in rule.alerts:
            assert alert.summary == alert.annotations["summary"] == "Omitted for replay"
            assert set(alert.annotations.values()) <= {"Omitted for replay", ""}
    assert baseline.read_text() == RULES


@pytest.mark.parametrize(
    "contents",
    [
        RULES.replace("FreezerWarm", "'{{ private }}'"),
        RULES.replace(
            "severity: warning", 'severity: warning\n    labels: {room: "{% private %}"}'
        ),
        RULES.replace("      description:", '      "{{ private }}":'),
        RULES.replace(
            "annotations: {summary: 'Literal private annotation'}",
            'annotations: {summary: {fake: "{{ private }}"}}',
        ),
        RULES.replace(
            "annotations: {summary: 'Literal private annotation'}",
            'annotations: {summary: "{{ private }}", summary: overwritten}',
        ),
        RULES.replace(
            "annotations: {summary: 'Literal private annotation'}",
            'annotations: {<<: {summary: "{{ private }}"}}',
        ),
        RULES.replace("severity: warning", "severity: warning\n    annotations: {summary: shadow}"),
        RULES.replace("id: motion", "id: freezer"),
        RULES.replace("name: MotionAgain", "name: Motion"),
        RULES.replace("      description:", "      description: !!str"),
        RULES.replace("      description:", "      description: &anchor"),
        RULES.replace("rules:\n", "scenes: {example: {intent: {}}}\nrules:\n"),
        RULES.replace("rules:\n", "rules: [[\n"),
        RULES.replace("Private annotation", "private" * 50),
        RULES.replace("Private annotation", "private" * 19_000),
        RULES.replace("severity: warning", "severity: warning\n    unexpected: value"),
        'targets: {light.hall: {default: {state: "{{ private }}"}}}',
        "- id: scene\n  while: {sensor.x: ready}\n  intent: {include: [unused]}",
    ],
)
async def test_omission_rejects_malformed_or_unsupported_input(tmp_path, contents):
    rules = tmp_path / "rules.yaml"
    rules.write_text(contents)
    with pytest.raises(ReplayInputError) as exc:
        await replay(REQUEST, rules, rules, None, omit_alert_annotations=True)
    assert "private" not in str(exc.value).lower()


@pytest.mark.parametrize("output", ["text", "json"])
def test_cli_reports_omission(tmp_path, output):
    capture, rules = tmp_path / "capture.json", tmp_path / "rules.yaml"
    capture.write_text(json.dumps(REQUEST))
    rules.write_text(RULES)
    cli = Path(__file__).resolve().parents[1] / "tools/replay_diff.py"
    result = subprocess.run(
        [
            sys.executable,
            str(cli),
            str(capture),
            str(rules),
            str(rules),
            "--omit-alert-annotations",
            "--format",
            output,
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    assert "private" not in result.stdout.lower()
    assert "notification content cannot be compared" in result.stdout
    if output == "json":
        assert json.loads(result.stdout)["omitted_alert_annotations"] == {
            "baseline": 4,
            "candidate": 4,
        }
    else:
        assert "Omitted alert annotation values (baseline 4, candidate 4)." in result.stdout


@pytest.mark.parametrize(
    ("contents", "message"),
    [
        ("rules: &rules [*rules]", "aliases and anchors"),
        ("rules: " + "[" * 25 + "]" * 25, "nesting"),
        ("rules: [" + "0," * 4100 + "]", "tokens"),
        (
            RULES.replace(
                "      description: |+", "      extra: 2025-01-01\n      description: |+"
            ),
            "timestamps",
        ),
        (RULES.replace("FreezerWarm", r'"\u007b\u007b private }}"'), "templates"),
    ],
)
async def test_preflight_guards_apply_with_omission(tmp_path, contents, message):
    rules = tmp_path / "rules.yaml"
    rules.write_text(contents)
    with pytest.raises(ReplayInputError, match=message):
        await replay(REQUEST, rules, rules, None, omit_alert_annotations=True)
