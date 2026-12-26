"""Browser coverage for repair drafts and optional diagnostic evidence."""

import pytest

from custom_components.intentional.document_validation import inspection_rules, validate_document
from custom_components.intentional.repair_advisor import repair_spans
from tests.test_frontend_browser import CHROMIUM, page  # noqa: F401

pytestmark = pytest.mark.skipif(not CHROMIUM, reason="system Chromium is required")


def _open_advisor(page, *, admin=False, extra="", count=2):  # noqa: F811
    contents = page.evaluate("extra => rules += extra", extra)
    inspection = None
    if extra:
        loaded, findings = validate_document(contents)
        assert not findings["errors"]
        inspection = inspection_rules(loaded)
    page.evaluate("""({spans, admin, inspection}) => {
      const original = api;
      window.calls = [];
      window.api = async (method, path, body) => {
        calls.push({method, path, body});
        if (body?.inspection) return {inspection: inspection ?? [{
          id: 'occupied', rule_id: 'occupied', enabled: true,
          inputs: ['binary_sensor.motion', 'sensor.hidden'], target: 'light.desk', modifiers: []
        }]};
        if (body?.repair_advisor) return {valid: true, repair_spans: spans};
        if (path.startsWith('decision_log?')) {
          const time = Date.now() - 1000;
          return {events: [
            ...['first', 'second', 'first'].map((rule_id, i) => ({
              target: 'light.desk', kind: 'cause_changed', source: 'rule', rule_id, timestamp_ms: time + i
            })),
            {target: 'light.desk', kind: 'service_failed', timestamp_ms: time, secret: 'private value'},
            {target: 'light.unrelated', kind: 'service_failed', timestamp_ms: time},
            {target: 'light.desk', kind: 'service_failed', timestamp_ms: time - 7200000}
          ]};
        }
        return original(method, path, body);
      };
      hass.user = {is_admin: admin};
      hass.states['light.desk'].state = 'unavailable';
      hass.states['light.good'] = {state: 'off', attributes: {supported_color_modes: ['brightness']}};
      hass.states['light.simple'] = {state: 'off', attributes: {supported_color_modes: ['onoff']}};
      hass.states['switch.good'] = {state: 'off', attributes: {}};
      hass.states['binary_sensor.motion'].state = 'unknown';
      panel.hass = hass;
    }""", {"spans": repair_spans(contents), "admin": admin, "inspection": inspection})
    page.get_by_role("button", name="Inspect rules").click()
    assert page.evaluate("calls.every(call => !call.body?.repair_advisor && !call.path.startsWith('decision_log'))")
    scan = page.get_by_role("button", name="Check references")
    scan.focus()
    scan.press("Enter")
    page.get_by_text(f"{count} references need attention.").wait_for()
    assert scan.evaluate("node => node === node.getRootNode().activeElement")


def test_repair_restricts_capabilities_and_opens_unsaved_draft(page):  # noqa: F811
    page.set_viewport_size({"width": 390, "height": 800})
    _open_advisor(page)
    assert page.get_by_role("button", name="Check last hour").count() == 0
    assert page.get_by_text("This reference needs a manual YAML edit.").is_visible()
    selector = page.get_by_label("Replacement for light.desk")
    assert selector.locator("option").all_text_contents() == ["Choose an entity", "light.good"]
    page.get_by_role("button", name="Create repair draft").press("Enter")
    assert page.get_by_text("Choose a currently available, compatible replacement.").is_visible()
    selector.select_option("light.good")
    page.get_by_role("button", name="Create repair draft").press("Enter")
    editor = page.locator(".yaml-editor")
    assert editor.input_value() == page.evaluate("rules.replace('light.desk:', 'light.good:')")
    assert editor.evaluate("node => node === node.getRootNode().activeElement")
    assert page.get_by_role("button", name="Review changes").is_enabled()
    page.wait_for_function("calls.some(call => call.body?.contents?.includes('light.good:'))")
    assert page.evaluate("calls.every(call => call.method !== 'PUT' && !call.path.startsWith('decision_log'))")


def test_repair_evidence_is_scoped_and_existing_draft_survives(page):  # noqa: F811
    _open_advisor(page, admin=True)
    page.get_by_label("Recent evidence for target").select_option("light.desk")
    page.get_by_role("button", name="Check last hour").press("Enter")
    page.get_by_text("1 recorded service failure", exact=False).wait_for()
    assert page.get_by_text("3 recorded control changes", exact=False).is_visible()
    assert page.get_by_text("Possible contention between Intentional rules", exact=False).is_visible()
    assert page.get_by_text("private value", exact=False).count() == 0
    assert page.evaluate("""() => {
      const queries = calls.filter(call => call.path.startsWith('decision_log?'));
      const params = new URLSearchParams(queries[0].path.split('?')[1]);
      return queries.length === 1 && params.get('target') === 'light.desk'
        && params.get('limit') === '50' && params.get('until_ms') - params.get('since_ms') === 3600000;
    }""")
    page.evaluate(r"""() => {
      panel._editorMode = 'document';
      panel._contents = rules + '# unsaved draft\n';
      panel._dirty = true;
      panel._render();
    }""")
    assert page.get_by_role("button", name="Create repair draft").count() == 0
    page.get_by_role("button", name="Continue editing", exact=True).last.press("Enter")
    assert page.locator(".yaml-editor").input_value().endswith("# unsaved draft\n")


def test_one_rule_handoff_does_not_imply_contention(page):  # noqa: F811
    summary = page.evaluate("""() => summarizeRepairEvidence([
      {target: 'switch.one', timestamp_ms: 10, kind: 'cause_changed', source: 'rule', rule_id: 'a'},
      {target: 'switch.one', timestamp_ms: 20, kind: 'cause_changed', source: 'rule', rule_id: 'b'},
      {target: 'switch.one', timestamp_ms: 30, kind: 'cause_changed', source: 'manual'},
      {target: 'switch.one', timestamp_ms: 40, kind: 'service_applied', rule_id: 'a'}
    ], 'switch.one', 0, 60)""")
    assert summary == "3 recorded control changes"


def test_selector_collision_requires_manual_repair(page):  # noqa: F811
    _open_advisor(page, extra="    select: [{domain: light, state: on}]\n", count=1)
    assert page.get_by_text("Target selectors may already control the replacement.", exact=False).is_visible()
    assert page.get_by_label("Replacement for light.desk").count() == 0
    page.evaluate("panel._draftRepair('light.desk', 'light.good')")
    assert page.evaluate("!panel._dirty && panel._screen === 'inspection'")
    assert page.get_by_role("button", name="Open YAML editor").is_visible()


def test_missing_literal_effect_target_is_an_authored_reference(page):  # noqa: F811
    _open_advisor(page, extra="""- id: effect-only
  while: {binary_sensor.motion: on}
  effect: {service: switch.turn_off, target: {entity_id: switch.hidden}}
""")
    assert page.get_by_text("switch.hidden", exact=True).is_visible()
    assert page.get_by_text("effect-only", exact=True).count() >= 1
    assert page.get_by_label("Replacement for switch.hidden").count() == 0
