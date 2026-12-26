"""Test capture plans through the desktop CLI entry points."""

import json
import subprocess
import sys

import pytest

START = "2026-01-15T18:00:00Z"
END = "2026-01-15T18:00:02Z"


def run_tool(name, *args):
    return subprocess.run(
        [sys.executable, "-m", f"tools.{name}", *args], capture_output=True, text=True
    )


def output(name, *args):
    result = run_tool(name, *args)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


@pytest.mark.parametrize("omit_annotations", [False, True])
def test_plan_drives_offline_replay(tmp_path, omit_annotations):
    baseline, candidate, history, capture = (
        tmp_path / name for name in ("left.yaml", "right.yaml", "history.json", "capture.json")
    )
    baseline.write_text("""
- id: private-rule
  when: binary_sensor.hall.changed and sensor.lux.level < 10 and time_of_day == "18:00"
  emit:
    target: light.hall
    set:
      state: "on"
""")
    candidate.write_text("""
- id: other-private-rule
  when: sensor.lux.level < 10 and sensor.mode == "private-value"
  emit:
    target: light.hall
    set:
      state: "off"
""")
    omission_flags = []
    if omit_annotations:
        with baseline.open("a") as stream:
            stream.write("""
  alert:
    name: HallMotion
    resolve_after: 2m
    severity: info
    annotations:
      summary: "{{ states('sensor.private_annotation') }}"
""")
        rejected = run_tool("capture_plan", baseline, candidate)
        assert rejected.returncode == 2
        assert rejected.stdout == ""
        assert "sensor.private_annotation" not in rejected.stderr
        omission_flags.append("--omit-alert-annotations")

    plan = output("capture_plan", baseline, candidate, *omission_flags)
    if omit_annotations:
        assert plan.pop("omitted_alert_annotations") == 1
    assert plan == {
        "observations": {"binary_sensor.hall": [], "sensor.lux": ["level"], "sensor.mode": []},
        "literal_actual_targets": ["light.hall"],
        "clock_required": True,
        "inferred_change_pulses": ["binary_sensor.hall.changed"],
        "unsupported_fields": [],
        "limitations": [],
    }

    def row(entity, state, at=START, **attributes):
        return {"entity_id": entity, "state": state, "last_changed": at, "attributes": attributes}

    history.write_text(
        json.dumps(
            [
                [row("sensor.lux", "5", level=5, private="excluded")],
                [row("binary_sensor.hall", "off"), row("binary_sensor.hall", "on", END)],
                [row("sensor.mode", "private-value")],
                [row("light.hall", "off")],
            ]
        )
    )
    flags = []
    for entity, attributes in plan["observations"].items():
        flags.extend(["--entity", entity])
        for attribute in attributes:
            flags.extend(["--attribute", f"{entity}:{attribute}"])
    for target in plan["literal_actual_targets"]:
        flags.extend(["--entity", target])
    timeline = output(
        "replay_capture",
        "--history",
        history,
        "--start",
        START,
        "--end",
        END,
        "--timezone",
        "UTC",
        *flags,
    )
    assert "private" not in timeline["timeline"][0]["actual"]["sensor.lux"]["attributes"]
    capture.write_text(json.dumps(timeline))
    report = output(
        "replay_diff",
        capture,
        baseline,
        candidate,
        "--start",
        START,
        "--format",
        "json",
        *omission_flags,
    )
    if omit_annotations:
        assert report["omitted_alert_annotations"] == {"baseline": 1, "candidate": 0}
        assert "sensor.private_annotation" not in json.dumps(report)

    assert report["differences"]
    for coverage in report["coverage"].values():
        assert coverage["static_fields_never_recorded"] == []
        assert coverage["projected_targets_without_initial_actual"] == []
    assert report["coverage"]["baseline"]["inferred_change_pulse_fields"] == [
        "binary_sensor.hall.changed"
    ]


@pytest.mark.parametrize(
    "source",
    [
        "private-value: [",
        "rules: []\nrules: [] # private-value",
        "- id: private-value\n  when: 'sensor.a == 1'\n  when: 'sensor.b == 2'",
        "&private-anchor [*private-anchor]",
        "# private-value" + " " * (128 * 1024),
    ],
    ids=["malformed", "duplicate-root", "duplicate-rule", "alias", "oversize"],
)
def test_bad_input_has_no_source_in_diagnostics(tmp_path, source):
    path = tmp_path / "private-path.yaml"
    path.write_text(source)
    result = run_tool("capture_plan", path)
    assert result.returncode == 2
    assert result.stdout == ""
    assert "private" not in result.stderr


def test_plan_marks_unsupported_pulses_and_generated_values(tmp_path):
    rules = tmp_path / "rules.yaml"
    rules.write_text("""
- id: generated
  when: event.door.triggered and binary_sensor.motion == "on"
  for:
    entity: input_number.delay
    default: 2m
  emit:
    target: light.hall
    generate:
      brightness_pct:
        kind: sample
        from: [10, 20]
        every: 1s
""")
    plan = output("capture_plan", rules)
    assert plan["observations"] == {"binary_sensor.motion": [], "input_number.delay": []}
    assert plan["literal_actual_targets"] == ["light.hall"]
    assert plan["unsupported_fields"] == ["event.door.triggered"]
    assert plan["limitations"] == ["generator_samples_are_not_captured"]
    assert not plan["clock_required"]


def test_reject_plan_that_cannot_fit_capture_limits(tmp_path):
    rules = tmp_path / "rules.yaml"
    when = " or ".join(f"sensor.item_{index} == 1" for index in range(101))
    rules.write_text(f"- id: wide\n  when: {when}\n  emit: {{target: light.hall}}\n")
    result = run_tool("capture_plan", rules)
    assert result.returncode == 2
    assert "observations exceed replay_capture per-step limits" in result.stderr


def test_plan_keeps_lifecycle_dependencies_and_does_not_expand_selectors(tmp_path):
    rules = tmp_path / "rules.yaml"
    rules.write_text("""
- id: climate
  while:
    sensor.temperature:
      enter: {gte: 25}
      exit: {lt: 20}
  hold:
    until:
      binary_sensor.window: on
  intent: {light.test: {state: on}}
- id: selector
  observe:
    select:
      entities:
        - domain: binary_sensor
          area: private-area
          state: on
  intent:
    select:
      - domain: light
        area: private-area
        brightness_pct: 20
""")
    plan = output("capture_plan", rules)
    assert plan["observations"] == {"sensor.temperature": [], "binary_sensor.window": []}
    assert plan["literal_actual_targets"] == ["light.test"]
    assert plan["limitations"] == [
        "selector_observations_need_memberships_and_fields",
        "selector_targets_need_memberships",
    ]


def test_clock_adjusted_hold_coverage_agrees_with_capture_plan(tmp_path):
    rules = tmp_path / "night.yaml"
    daytime = tmp_path / "day.yaml"
    capture = tmp_path / "capture.json"
    source = """
- id: office
  while: {binary_sensor.office: on}
  hold:
    after:
      tiers: [{active_for: 0s, duration: 30s}]
      adjustments: [{from: "22:00", until: "06:00", add: 5s}]
      max: 35s
  intent: {light.office: {state: on}}
"""
    rules.write_text(source)
    daytime.write_text(
        source.replace('adjustments: [{from: "22:00", until: "06:00", add: 5s}]', "adjustments: []")
    )
    plan = output("capture_plan", rules)
    assert plan["clock_required"]
    assert plan["observations"] == {"binary_sensor.office": []}
    assert not output("capture_plan", daytime)["clock_required"]
    timeline = [
        {"states": {"binary_sensor.office.state": "on"}},
        {"advance_ms": 1000, "states": {"binary_sensor.office.state": "off"}},
        {"advance_ms": 30_000},
        {"advance_ms": 5000},
    ]
    capture.write_text(json.dumps({"timeline": timeline}))
    clockless = output("replay_diff", capture, rules, daytime, "--format", "json")
    assert clockless["coverage"]["baseline"]["static_fields_never_recorded"] == [
        "__time__.time_of_day"
    ]
    assert clockless["coverage"]["candidate"]["static_fields_never_recorded"] == []
    assert clockless["differences"] == []

    for step in timeline[:2]:
        step["states"]["__time__.time_of_day"] = "23:00"
    capture.write_text(json.dumps({"timeline": timeline}))
    misplaced = output("replay_diff", capture, rules, daytime, "--format", "json")
    assert misplaced["coverage"] == clockless["coverage"]
    assert misplaced["differences"] == []

    # Supply the first real clock sample as the observation falls.
    timeline[1]["time_of_day"] = "23:00"
    capture.write_text(json.dumps({"timeline": timeline}))
    timed = output("replay_diff", capture, rules, daytime, "--format", "json")
    assert timed["coverage"]["baseline"]["static_fields_recorded_at_first_step"] == 1
    assert timed["coverage"]["baseline"]["static_fields_recorded_later_only"] == 1
    assert timed["coverage"]["baseline"]["static_fields_never_recorded"] == []
    assert [step["at"]["elapsed_ms"] for step in timed["differences"]] == [31_000, 36_000]
    assert [step["desired_field_withdrawals"][0]["side"] for step in timed["differences"]] == [
        "candidate",
        "baseline",
    ]
