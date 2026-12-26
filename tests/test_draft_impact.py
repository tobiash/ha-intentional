"""Contract and panel regressions for the Review changes impact preview."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from tests.dependencies import require_test_dependency
from tests.test_frontend_panel import _run_panel_js


@pytest.mark.asyncio
async def test_review_endpoints_expose_distinct_actual_and_desired_snapshots() -> None:
    require_test_dependency("homeassistant", reason="homeassistant not installed")
    from custom_components.intentional import api
    from custom_components.intentional._engine.engine import Engine
    from custom_components.intentional._engine.yaml_loader import load_rules_from_string

    current = """- id: desk
  while: {binary_sensor.ready: 'on'}
  hold: {until: {binary_sensor.release: 'on'}}
  intent: {light.desk: {state: 'on', brightness_pct: 60}}
"""
    engine = Engine()
    engine.load_rules(load_rules_from_string(current))
    engine.update_state("binary_sensor.ready", "on")
    engine.evaluate_all()
    before = engine.export_lifecycle_records()
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=lambda _: [SimpleNamespace(entry_id="entry")]),
        data={api.DOMAIN: {"entry": engine}},
        states={"light.desk": SimpleNamespace(entity_id="light.desk", state="off", attributes={})},
    )

    class Request:
        app = {"hass": hass}

        async def json(self):
            return {"contents": current.replace("60", "61"), "horizons_ms": [0, 60000]}

    request = Request()
    world = json.loads((await api.IntentionalWorldView().get(request)).body)
    preview = json.loads((await api.IntentionalPreviewView().post(request)).body)
    dry_run = json.loads((await api.IntentionalDryRunView().post(request)).body)
    assert world["desired_records"][0]["desired"]["brightness_pct"] == 60
    assert preview["preview"][0]["desired"]["brightness_pct"] == 61
    assert preview["preview"][0]["actual"]["state"] == "off"
    assert {"field": "state", "from": "off", "to": "on", "changed": True} in (
        preview["preview"][0]["changes"]
    )
    assert [phase["horizon_ms"] for phase in preview["phases"]] == [0, 60000]
    assert dry_run["preview"] == []
    assert engine.export_lifecycle_records() == before

    engine.update_state("binary_sensor.ready", "off")
    engine.evaluate_all()

    class CommentOnlyRequest(Request):
        async def json(self):
            return {"contents": "# comment only\n" + current, "horizons_ms": [0, 60000]}

    held_world = json.loads((await api.IntentionalWorldView().get(request)).body)
    held_preview = json.loads((await api.IntentionalPreviewView().post(CommentOnlyRequest())).body)
    assert held_world["targets"][0]["rules"][0]["phase"] == "held"
    assert held_preview["preview"] == []
    impact = _run_panel_js(
        f"compareReviewImpact({json.dumps(held_world)}, {json.dumps(held_preview)})"
    )
    assert impact["targets"] == []
    assert impact["history"][0]["target"] == "light.desk"

    class SelectorRequest(Request):
        async def json(self):
            return {
                "contents": """# comment only
- id: desk
  while: {binary_sensor.ready: 'on'}
  intent:
    select:
      - domain: light
        area: office
        brightness_pct: 60
""",
                "horizons_ms": [0, 60000],
            }

    selector_response = await api.IntentionalPreviewView().post(SelectorRequest())
    assert selector_response.status == 400
    assert "Missing simulated selector memberships" in selector_response.text


def test_review_renders_candidate_delta_with_effects_and_separate_drift() -> None:
    html = _run_panel_js(r"""(() => {
      const world = {
        desired_records: [
          {target: "light.desk", desired: {state: "on", brightness_pct: 60}},
          {target: "switch.old", desired: {state: "on"}},
        ],
        targets: [{target: "light.desk", plan_match: "mismatch",
          fields: [{field: "brightness_pct", modifiers: [{operation: "cap", value: 60}]}]}],
      };
      const preview = {preview: [
        {target: "light.desk", desired: {state: "on", brightness_pct: 61}, changes: [
          {field: "state", from: "off", to: "on", changed: true},
          {field: "brightness_pct", from: 50, to: 61, changed: true},
        ]},
        {target: "switch.new", desired: {state: "off"}},
      ], phases: [{horizon_ms: 60000, effects: [{domain: "notify", service: "send", rule_id: "<desk>"}]}]};
      const panel = new IntentionalPanel();
      panel._preview = {...preview, impact: compareReviewImpact(world, preview)};
      return panel._renderPreview();
    })()""")
    assert "60% → 61%" in html
    assert "50% → 61%" not in html.split("Technical details")[0]
    assert "Current modifiers: cap 60" in html
    assert "Potential withdrawal" in html
    assert "New desired target" in html
    assert "Existing drift (1 target)" in html
    assert "off → on" in html
    assert "notify.send · &lt;desk&gt; · By 60 s" in html


def test_review_discloses_missing_baseline_and_distinguishes_empty_impact() -> None:
    result = _run_panel_js(r"""(async () => {
      const panel = new IntentionalPanel();
      panel._screen = "edit";
      panel._render = () => {};
      panel._validate = async () => true;
      panel._api = async (_method, path) => {
        if (path === "world") throw new Error("offline");
        return {valid: true, preview: []};
      };
      await panel._review();
      const unavailable = panel._renderPreview();
      const preview = {preview: []};
      panel._preview = {...preview, impact: compareReviewImpact({desired_records: []}, preview)};
      return {unavailable, empty: panel._renderPreview(), stage: panel._stage};
    })()""")
    assert result["stage"] == "Reviewed"
    assert "Current desired state is unavailable" in result["unavailable"]
    assert "No resolved desired-state changes" not in result["unavailable"]
    assert "No resolved desired-state changes" in result["empty"]


def test_review_compares_configured_modifiers_even_when_live_values_match() -> None:
    result = _run_panel_js(r"""(async () => {
      const panel = new IntentionalPanel();
      panel._screen = "edit";
      panel._render = () => {};
      panel._document = {contents: "published"};
      panel._validate = async () => {
        panel._validation = {normalized: [{id: "cap", target: "light.desk", cap: {brightness_pct: 70}}]};
        return true;
      };
      panel._api = async (_method, path, data) => {
        if (path === "world") return {desired_records: []};
        if (path === "validate" && data.contents === "published") return {
          valid: true, normalized: [{id: "cap", target: "light.desk", cap: {brightness_pct: 60}}],
        };
        return {valid: true, preview: []};
      };
      await panel._review();
      return panel._renderPreview();
    })()""")
    assert "No resolved desired-state changes" in result
    assert "Configured modifier changes (1)" in result
    assert "60 → 70" in result
