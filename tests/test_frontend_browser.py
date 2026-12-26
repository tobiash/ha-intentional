"""Optional real-browser panel regressions (Playwright + system Chromium)."""

from pathlib import Path
from shutil import which

import pytest
import yaml

playwright = pytest.importorskip("playwright.sync_api", reason="optional browser tests need Playwright")
CHROMIUM = which("chromium") or which("google-chrome")
pytestmark = pytest.mark.skipif(not CHROMIUM, reason="system Chromium is required")
PANEL = Path(__file__).parent.parent / "custom_components/intentional/frontend/intentional-panel.js"


@pytest.fixture
def page():
    with playwright.sync_playwright() as manager:
        browser = manager.chromium.launch(executable_path=CHROMIUM, headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        page.set_default_timeout(5_000)
        page.set_content("""<style>
          body { margin: 0; font: 16px Arial; --primary-text-color: #202124;
            --secondary-text-color: #59636b; --primary-background-color: #fafafa;
            --secondary-background-color: #edf1f4; --card-background-color: white;
            --divider-color: #ddd; --primary-color: #006b8f; --text-primary-color: white; }
          #ha-scroll { height: 800px; overflow: auto; }
        </style><div id="ha-scroll"><intentional-panel></intentional-panel></div>""")
        page.add_script_tag(path=str(PANEL))
        page.evaluate("""() => {
          window.panel = document.querySelector('intentional-panel');
          window.rules = '- id: occupied\\n  reason: Keep the room comfortable\\n  while:\\n    binary_sensor.motion: on\\n  intent:\\n    light.desk:\\n      state: on\\n      brightness_pct: 60\\n';
          window.world = {authored_rules: [{rule_id: 'occupied', active: true}], targets: [{
            target: 'light.desk', desired: {state: 'on', brightness_pct: 60},
            actual: {state: 'off'}, plan_match: 'mismatch',
            fields: [{field: 'brightness_pct', value: 60, provider: {rule_id: 'occupied', authority: 'automation'}}]
          }]};
          window.api = async (_method, path) => {
            if (path === 'rules/document') return {contents: rules, generation: 'g1', authored_rules: [{id: 'occupied', definition: {id: 'occupied', reason: 'Keep the room comfortable', while: {'binary_sensor.motion': 'on'}, intent: {'light.desk': {state: 'on', brightness_pct: 60}}}}]};
            if (path === 'world') return world;
            if (path === 'rules/history') return new Promise(() => {});
            if (path === 'alerts?scope=current') return {alerts: [], resolved_total: 0};
            if (path === 'validate') return {valid: true, normalized: []};
            return {status: 'ok', version: 'local'};
          };
          window.hass = {states: {'light.desk': {state:'off', attributes: {friendly_name:'Desk lamp'}}, 'binary_sensor.motion': {state: 'on', attributes: {friendly_name: 'Room motion', device_class:'motion'}}}, callApi: (_method, path, data) => api(_method, path.replace('intentional/', ''), data)};
        }""")
        yield page
        browser.close()


def test_delayed_data_shows_loading_and_never_false_alignment(page):
    page.evaluate("""() => {
      const original = api;
      window.api = (method, path, data) => path === 'world' ? new Promise(resolve => {window.releaseWorld = resolve;}) : original(method, path, data);
      panel.hass = hass;
    }""")
    page.get_by_role("heading", name="Loading intentions…").wait_for()
    assert page.get_by_text("Your home is aligned").count() == 0
    page.evaluate("releaseWorld(world)")
    page.get_by_role("heading", name="1 rule needs attention").wait_for()
    assert page.evaluate("panel._busy") is False
    page.locator("button[data-rule-id='occupied']").click()
    page.get_by_role("heading", name="Desk lamp").wait_for()
    assert page.get_by_text("Off · expected 60%", exact=True).is_visible()
    assert page.get_by_text("This rule requests", exact=True).is_hidden()
    assert page.get_by_text("Room motion", exact=True).is_visible()


@pytest.mark.parametrize("mode", ["visual", "yaml"])
def test_editor_node_focus_selection_and_outer_scroll_survive_updates(page, mode):
    page.evaluate("panel.hass = hass")
    page.wait_for_function("panel._busy === false")
    page.evaluate("""mode => {
      panel._selectRule('occupied', {screen: 'edit'});
      if (mode === 'yaml') {
        panel._selectedRuleContents += '\\n' + '# A long comment\\n'.repeat(100);
        panel._showYamlRule();
      }
      if (mode === 'visual') panel.shadowRoot.querySelector('[data-editor-disclosure="rule-options"]').open = true;
      window.editor = panel.shadowRoot.querySelector(mode === 'yaml' ? '.yaml-editor' : '[data-field="notes"]');
      editor.focus();
      editor.value = mode === 'yaml' ? editor.value : 'Unsaved note';
      editor.dispatchEvent(new Event('input', {bubbles: true}));
      editor.setSelectionRange(3, 8);
      if (mode === 'yaml') { editor.style.height = '420px'; editor.scrollTop = 180; }
      document.querySelector('#ha-scroll').scrollTop = 360;
      window.before = {outer: document.querySelector('#ha-scroll').scrollTop, inner: editor.scrollTop, contents: panel._candidateContents()};
    }""", mode)
    page.evaluate("""async () => {
      for (let i = 0; i < 3; i++) { await panel._refreshWorld(); await panel._validate({quiet: true}); }
    }""")
    actual = page.evaluate("""() => ({
      connected: editor.isConnected, focused: panel.shadowRoot.activeElement === editor,
      selection: [editor.selectionStart, editor.selectionEnd],
      sameOuter: document.querySelector('#ha-scroll').scrollTop === before.outer,
      sameInner: editor.scrollTop === before.inner,
      sameDraft: panel._candidateContents() === before.contents,
    })""")
    assert actual == {"connected": True, "focused": True, "selection": [3, 8], "sameOuter": True, "sameInner": True, "sameDraft": True}
    if mode == "visual":
        page.locator("button[data-action='add-condition']").click()
        assert page.evaluate("panel._selectedRuleForm.conditions.length") == 2


def test_change_guidance_opens_correct_editor_section_on_mobile(page):
    page.set_viewport_size({"width": 390, "height": 800})
    page.evaluate("panel.hass = hass")
    page.wait_for_function("panel._busy === false")
    page.locator("button[data-rule-id='occupied']").click()
    page.get_by_text("Technical details", exact=True).click()
    page.get_by_role("button", name="Change how long it stays active").click()
    assert page.evaluate("panel.shadowRoot.activeElement.dataset.field") == "holdMode"
    page.locator("select[data-field='holdMode']").select_option("after")
    assert page.locator("input[data-field='holdAfter']").is_visible()
    assert page.evaluate("document.body.scrollWidth <= innerWidth")


def test_live_refresh_preserves_rule_buttons_and_search_focus(page):
    page.evaluate("panel.hass = hass")
    page.wait_for_function("panel._busy === false")
    page.evaluate("window.originalRule = panel.shadowRoot.querySelector('[data-rule-id]')")
    search = page.get_by_placeholder("Name, room or target")
    search.fill("comfortable")
    page.evaluate("""async () => {
      window.originalSearch = panel.shadowRoot.querySelector('[data-rule-search]');
      for (let i = 0; i < 3; i++) await panel._refreshWorld();
    }""")
    assert page.evaluate("originalRule.isConnected && originalSearch.isConnected && panel.shadowRoot.activeElement === originalSearch")
    page.locator("button[data-rule-id='occupied']").click()
    assert page.evaluate("panel._selectedRuleId") == "occupied"


def test_realistic_rule_shapes_have_truthful_details_and_safe_editor_modes(page):
    contents = (Path(__file__).parent / "fixtures/ui_realistic_rules.yaml").read_text()
    descriptors = [{"id": rule["id"], "definition": rule} for rule in yaml.safe_load(contents)]
    page.evaluate("""({contents, descriptors}) => {
      window.rules = contents;
      const oldApi = api;
      window.api = (m, p, d) => p === 'rules/document' ? Promise.resolve({contents, authored_rules: descriptors, generation:'realistic'}) : oldApi(m,p,d);
      panel.hass = hass;
    }""", {"contents": contents, "descriptors": descriptors})
    page.wait_for_function("panel._busy === false")
    page.locator('details[data-key="waiting"] > summary').click()
    page.locator("button[data-rule-id='bedroom-off-at-23']").click()
    assert page.get_by_text('time_of_day == "23:00" and light.bedroom.state == "on"', exact=True).is_visible()
    page.get_by_text("Technical details", exact=True).click()
    assert page.get_by_text("state = off", exact=True).first.is_visible()
    assert page.get_by_role("button", name="Edit YAML", exact=True).is_visible()
    page.evaluate("panel._selectRule('office-soft-light')")
    page.get_by_role("button", name="Edit rule", exact=True).click()
    assert page.locator("input[data-field='reason']").input_value().endswith("for comfortable evenings")
    assert page.locator("input[data-field='labels']").input_value() == "office, lighting"
    assert page.evaluate("panel._dirty") is False


def test_compact_editor_reviews_before_applying_and_keeps_source_in_sync(page):
    page.set_viewport_size({"width": 390, "height": 790})
    page.evaluate("""() => {
      const prev = api;
      window.writes = [];
      window.api = async (method, path, data) => {
        if (path === 'preview') return {valid:true, preview:[{target:'light.desk',
          changes:[{field:'brightness_pct',from:60,to:61,changed:true}]}]};
        if (method === 'PUT') {
          writes.push(data);
          return {generation:'g2',contents:data.contents};
        }
        return prev(method, path, data);
      };
      panel.hass = hass;
    }""")
    page.get_by_role("button", name="Desk lamp", exact=False).click()
    page.get_by_role("button", name="Edit rule", exact=True).click()
    review = page.get_by_role("button", name="Review changes")
    assert review.is_disabled()
    assert review.bounding_box()["y"] + review.bounding_box()["height"] < 790
    slider = page.get_by_role("slider", name="Set brightness")
    slider.press("ArrowRight")
    assert slider.get_attribute("aria-valuetext") == "61 percent"
    page.get_by_text("View YAML", exact=True).click()
    assert "brightness_pct: 61" in page.locator("[data-rule-source]").inner_text()
    review.click()
    page.get_by_role("button", name="Back to editing").click()
    assert slider.input_value() == "61"
    assert page.evaluate("writes") == []
    review.click()
    assert page.get_by_text("60% → 61%", exact=True).is_visible()
    page.get_by_role("button", name="Apply changes").click()
    page.get_by_role("heading", name="Desk lamp").wait_for()
    [write] = page.evaluate("writes")
    assert write["expected_generation"] == "g1"
    assert yaml.safe_load(write["contents"])[0]["intent"]["light.desk"]["brightness_pct"] == 61


def test_normal_groups_keep_user_choice_and_search_reveals_matches(page):
    page.evaluate("world.targets[0].plan_match = 'match'; panel.hass = hass")
    group = page.locator('details[data-key="active"]')
    group.locator("summary").click()
    page.evaluate("panel._refreshWorld()")
    assert not group.evaluate("node => node.open")
    page.get_by_placeholder("Name, room or target").fill("desk")
    assert page.locator("[data-rule-id='occupied']").is_visible()


def test_published_rules_reuse_parsed_forms_and_refresh_live_state(page):
    page.evaluate("panel.hass = hass")
    page.wait_for_function("!panel._busy")
    page.evaluate("""async () => {
      window.parsed = panel._ledgerRules()[0].form;
      world.targets[0].actual.state = 'on';
      world.targets[0].actual.attributes = {brightness:153};
      world.targets[0].plan_match = 'match';
      await panel._refreshWorld();
    }""")
    assert page.evaluate("panel._ledgerRules()[0].form === parsed")
    assert "60%" in page.locator("button.rule").inner_text()
    assert "Off" not in page.locator("button.rule").inner_text()
    page.evaluate("""async () => {
      panel._selectRule('occupied', {screen:'edit'});
      panel._selectedRuleForm.conditions[0].value = 'off';
      await panel._refreshWorld();
    }""")
    assert page.evaluate("panel._ledgerRules()[0].form.conditions[0].value") == "on"
    page.evaluate("panel._load()")
    assert page.evaluate("panel._ledgerRules()[0].form !== parsed")


def test_waiting_rules_start_collapsed_and_back_restores_list_position(page):
    page.set_viewport_size({"width": 390, "height": 790})
    page.evaluate("""() => {
      const defs = Array.from({length: 24}, (_, i) => ({
        id: 'security-camera-' + i, reason: 'Observe camera ' + i + ' when the house is empty for an extended period',
        while: {'input_select.mode': 'Away'}, intent: {'switch.record': {state: 'on'}}
      }));
      hass.states['input_select.mode'] = {state:'Home', attributes:{friendly_name:'Mode', options:['Home','Away','Night']}};
      const prev = api;
      window.api = async (method, path, data) => path === 'rules/document'
        ? {generation:'many', contents: defs.map(d => rules.replace('occupied', d.id)
           .replace('binary_sensor.motion: on','input_select.mode: Away').replace('Keep the room comfortable',d.reason)
           .replace('light.desk','switch.record').replace('      brightness_pct: 60','')).join(''),
           authored_rules:defs.map(d => ({id:d.id,definition:d}))} : prev(method,path,data);
      world.authored_rules = defs.map(d=>({rule_id:d.id,active:false}));
      world.targets = [];
      panel.hass = hass;
    }""")
    page.wait_for_function("!panel._busy")
    waiting = page.locator('details[data-key="waiting"]')
    assert not waiting.evaluate("node => node.open")
    waiting.locator("summary").click()
    labels = page.locator(".rule-title").all_text_contents()
    assert len(set(labels)) == 24
    assert max(map(len, labels)) < 45
    last = page.locator('button[data-rule-id="security-camera-23"]')
    last.scroll_into_view_if_needed()
    before = page.locator("#ha-scroll").evaluate("n => n.scrollTop")
    assert before > 0
    last.click()
    page.get_by_role("button", name="All rules").click()
    assert last.evaluate("n => n === n.getRootNode().activeElement")
    assert waiting.evaluate("node => node.open")
    assert page.locator("#ha-scroll").evaluate("n => n.scrollTop") == before
    last.click()
    page.get_by_role("button", name="Edit rule", exact=True).click()
    mode = page.locator('[data-editor-shortcut="when"]')
    assert mode.input_value() == "Away"
    mode.select_option("Night")
    assert page.evaluate("panel._selectedRuleForm.conditions[0].value") == "Night"


def test_devices_search_refresh_and_rule_return_preserve_context(page):
    page.set_viewport_size({"width": 390, "height": 790})
    page.evaluate("""() => {
      hass.entities = {'light.desk': {device_id:'fixture'}, 'switch.desk': {device_id:'fixture'}};
      hass.devices = {fixture: {name_by_user:'Desk fixture', area_id:'office'}};
      hass.areas = {office: {name:'Office'}};
      world.authored_rules.push({rule_id:'waiting', targets:['switch.desk'], active:false,
        phase:'pending', for_remaining_ms:2000});
      world.targets[0].manual_override = {remaining_ms:5000, fields:['state']};
      panel.hass = hass;
    }""")
    entry = page.get_by_role("button", name="Browse devices")
    entry.click()
    search = page.get_by_role("searchbox", name="Search devices or entities")
    search.fill("office fixture")
    group = page.get_by_role("heading", name="Desk fixture · Office").locator("..")
    assert group.locator("summary").count() == 2
    group.get_by_text("switch.desk", exact=True).click()
    assert group.get_by_text("Starts in 2s", exact=False).is_visible()

    search.fill("desk lamp")
    assert group.locator("summary").count() == 1
    page.evaluate("""async () => {
      hass.states['light.desk'].state = 'on';
      await panel._refreshWorld();
    }""")
    assert search.evaluate("node => panel.shadowRoot.activeElement === node")
    group.locator("summary").click()
    assert group.get_by_text("Expires in 5s", exact=False).is_visible()
    assert group.get_by_text("state: on, brightness_pct: 60", exact=True).is_visible()
    rule = group.get_by_role("button", name="Keep the room comfortable").first
    rule.click()
    page.get_by_role("button", name="Back to devices").click()
    assert search.input_value() == "desk lamp"
    assert rule.evaluate("node => panel.shadowRoot.activeElement === node")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.get_by_role("button", name="All rules").click()
    assert entry.evaluate("node => panel.shadowRoot.activeElement === node")


def test_devices_distinguish_live_state_from_matching_snapshot(page):
    page.evaluate("""() => {
      world.targets[0].actual = {state:'on'};
      world.targets[0].plan_match = 'match';
      hass.entities = {'light.desk': {name:'Task light', original_name:'Work light'}};
      panel.hass = hass;
    }""")
    page.get_by_role("button", name="Browse devices").click()
    search = page.get_by_role("searchbox", name="Search devices or entities")
    target = page.locator(".device-target")
    for term in ("Task light", "Work light"):
        search.fill(term)
        assert target.locator("summary").get_by_text("Desk lamp", exact=True).is_visible()
    target.locator("summary").click()
    assert target.get_by_text("Live state: Off", exact=False).is_visible()
    assert target.get_by_text("Live Home Assistant state", exact=True).locator("..").inner_text() == (
        "Live Home Assistant state\nOff"
    )
    assert target.get_by_text("State at last plan check", exact=True).locator("..").inner_text() == (
        "State at last plan check\nOn"
    )
    assert target.get_by_text("Service plan at last check", exact=True).locator("..").inner_text() == (
        "Service plan at last check\nMatched"
    )


def test_devices_label_retained_snapshot_when_live_entity_and_refresh_are_unavailable(page):
    page.evaluate("""() => {
      world.targets[0].actual = {state:'on'};
      world.targets[0].plan_match = 'match';
      panel.hass = hass;
    }""")
    page.get_by_role("button", name="Browse devices").click()
    target = page.locator(".device-target")
    target.locator("summary").click()
    page.evaluate("""async () => {
      const previous = api;
      window.api = async (method, path, data) => {
        if (path === 'world') throw new Error('Refresh failed');
        return previous(method, path, data);
      };
      delete hass.states['light.desk'];
      await panel._refreshWorld();
    }""")
    assert page.get_by_text("Showing the last Intentional snapshot.", exact=False).is_visible()
    assert target.get_by_text("Live state: Unavailable", exact=False).is_visible()
    assert target.get_by_text("Live Home Assistant state", exact=True).locator("..").inner_text() == (
        "Live Home Assistant state\nUnavailable"
    )
    assert target.get_by_text("State at last plan check", exact=True).locator("..").inner_text() == (
        "State at last plan check\nOn"
    )
