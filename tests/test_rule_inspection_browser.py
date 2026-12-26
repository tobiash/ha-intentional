"""Real-browser regressions for the read-only rule inspector."""

import pytest

from tests.test_frontend_browser import CHROMIUM, page  # noqa: F401

pytestmark = pytest.mark.skipif(not CHROMIUM, reason="system Chromium is required")


def test_inspection_is_on_demand_and_preserves_keyboard_focus(page):  # noqa: F811
    page.set_viewport_size({"width": 390, "height": 800})
    page.evaluate("""() => {
      const original = api;
      window.inspections = [];
      world.rule_generation = "g1";
      window.api = (method, path, data) => {
        if (path !== 'validate') return original(method, path, data);
        inspections.push(data);
        return new Promise(resolve => { window.completeInspection = resolve; });
      };
      panel.hass = hass;
    }""")
    entry = page.get_by_role("button", name="Inspect rules")
    entry.wait_for()
    assert page.evaluate("inspections.length") == 0
    entry.focus()
    entry.press("Enter")
    heading = page.get_by_role("heading", name="Rule inspection")
    assert heading.evaluate("node => node === node.getRootNode().activeElement")
    assert page.evaluate("inspections.length === 1 && inspections[0].inspection && inspections[0].contents === rules")
    search = page.get_by_role("searchbox", name="Search rules or entities")
    search.fill("motion")
    search.press("End")
    page.evaluate("""() => completeInspection({
      inspection: [
        {id:'occupied:1', rule_id:'occupied', inputs:['binary_sensor.motion'],
         target:'light.desk', enabled:true, modifiers:[]},
        {id:'occupied:2', rule_id:'occupied', inputs:['binary_sensor.motion'],
         target:'light.hall', enabled:true, dynamic_targets:true, modifiers:[]}
      ],
      warnings: [{code:'same_target_field_shadowing', certainty:'possible', target:'light.desk',
                  message:'Rules may both set light.desk brightness_pct.'}]
    })""")
    page.get_by_text("binary_sensor.motion → occupied → light.desk, light.hall, dynamic targets").wait_for()
    assert search.evaluate("node => node === node.getRootNode().activeElement && node.selectionStart === 6")
    search.fill("")
    filter_menu = page.get_by_label("Show", exact=True)
    filter_menu.select_option("possible")
    assert page.get_by_text("Possible write overlap").is_visible()
    filter_menu.select_option("observed")
    assert page.get_by_text("0 matching entries").is_visible()
    page.evaluate("""async () => {
      world.targets[0].fields[0].losing_providers = [{rule_id:'backup'}];
      await panel._refreshWorld();
    }""")
    assert page.get_by_text("Observed shadowing").is_visible()
    assert page.get_by_text("shadowed: backup", exact=False).is_visible()
    page.get_by_role("button", name="All rules").press("Enter")
    assert entry.evaluate("node => node === node.getRootNode().activeElement")


def test_inspection_can_retry_and_reports_invisible_state(page):  # noqa: F811
    page.evaluate("""() => {
      const original = api;
      let attempts = 0;
      window.api = (method, path, data) => {
        if (path !== 'validate') return original(method, path, data);
        if (++attempts === 1) return Promise.reject(new Error('Request failed'));
        return {inspection: [{id:'occupied', rule_id:'occupied', inputs:['sensor.missing'],
          target:'light.desk', enabled:true, modifiers:[]}]};
      };
      panel.hass = hass;
    }""")
    page.get_by_role("button", name="Inspect rules").click()
    assert page.get_by_role("alert").get_by_text("Request failed").is_visible()
    page.get_by_role("button", name="Retry inspection").press("Enter")
    page.get_by_label("Show", exact=True).select_option("references")
    assert page.get_by_text("State not visible", exact=True).is_visible()
    assert page.get_by_text("sensor.missing · occupied", exact=False).is_visible()


def test_inspection_does_not_join_runtime_targets_from_a_different_generation(page):  # noqa: F811
    page.evaluate("""() => {
      const original = api;
      window.api = (method, path, data) => path === 'validate' ? {
        inspection: [{id:'occupied', rule_id:'occupied', inputs:['binary_sensor.motion'],
          target:'light.desk', dynamic_targets:true, enabled:true, modifiers:[]}]
      } : original(method, path, data);
      world.rule_generation = 'g1';
      world.authored_rules[0].targets = ['light.desk', 'light.initial_member'];
      panel.hass = hass;
    }""")
    page.get_by_role("button", name="Inspect rules").click()
    page.get_by_text("runtime targets: light.initial_member", exact=False).wait_for()
    search = page.get_by_role("searchbox")
    search.focus()
    page.evaluate("""async () => {
      world.rule_generation = 'g2';
      world.authored_rules[0].targets = ['light.replacement'];
      world.targets[0].fields[0].losing_providers = [{rule_id:'backup'}];
      await panel._refreshWorld();
    }""")
    assert page.get_by_text("Rule document and live snapshot differ.", exact=False).is_visible()
    assert page.get_by_text("binary_sensor.motion → occupied → light.desk", exact=False).is_visible()
    assert page.get_by_text("runtime targets:", exact=False).count() == 0
    assert page.get_by_text("light.replacement", exact=False).count() == 0
    assert page.get_by_text("Observed shadowing").count() == 0
    assert search.evaluate("node => node === node.getRootNode().activeElement")
