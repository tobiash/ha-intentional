"""Regression coverage for opt-in inspection metadata."""

import json
from types import SimpleNamespace

from custom_components.intentional.api import IntentionalValidateView

CONTENTS = """
- id: motion
  while:
    binary_sensor.motion: on
  intent:
    light.desk: {state: on}
    light.hall: {state: on}
- id: always
  when: "true"
  intent:
    light.desk: {state: off, brightness_pct: {max: 60}}
- id: group
  observe:
    select:
      entities:
        - domain: binary_sensor
          area: kitchen
          state: on
  intent:
    light.desk: {state: on}
"""


async def test_validate_inspection_maps_inputs_outputs_and_preserves_warnings() -> None:
    class Request:
        app = {"hass": SimpleNamespace(states=SimpleNamespace(get=lambda _target: None))}
        inspect = True

        async def json(self):
            return {"contents": CONTENTS, "inspection": self.inspect}

    request = Request()
    response = await IntentionalValidateView().post(request)
    body = json.loads(response.body)
    assert response.status == 200, body
    assert body["valid"], body["errors"]
    rows = body.pop("inspection")
    motion = [row for row in rows if row["rule_id"] == "motion"]
    assert {row["target"] for row in motion} == {"light.desk", "light.hall"}
    assert all(row["inputs"] == ["binary_sensor.motion"] for row in motion)
    always = next(row for row in rows if row["rule_id"] == "always")
    assert always["modifiers"] == [{"target": "light.desk", "operation": "cap", "fields": ["brightness_pct"]}]
    group = next(row for row in rows if row["rule_id"] == "group")
    assert group["inputs"] == []
    assert group["dynamic_inputs"]
    overlap = next(
        item for item in body["warnings"]
        if item["code"] == "same_target_field_shadowing" and item["rule_ids"] == ["always", "group"]
    )
    assert overlap["certainty"] == "possible"
    assert overlap["basis"] != "both_unconditional"

    request.inspect = False
    baseline = await IntentionalValidateView().post(request)
    assert json.loads(baseline.body) == body
