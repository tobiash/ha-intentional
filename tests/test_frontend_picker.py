"""Browser coverage for searching and selecting entities in the visual editor."""

import pytest

from tests.test_frontend_browser import CHROMIUM
from tests.test_frontend_browser import page as page

pytestmark = pytest.mark.skipif(not CHROMIUM, reason="system Chromium is required")


@pytest.fixture
def editor(page):
    page.evaluate("""() => {
      for (let i = 0; i < 1400; i++) {
        hass.states[`sensor.a_${i}`] = {state: '19', attributes: {friendly_name: 'A weather temperature'}};
      }
      hass.states['sensor.z_outdoor'] = {
        state: '22.5', attributes: {friendly_name: 'Weather', device_class: 'temperature', unit_of_measurement: '°C'}
      };
      hass.entities = {'sensor.z_outdoor': {device_id: 'outdoor'}};
      hass.devices = {outdoor: {area_id: 'north_porch', model: 'Thermometer'}};
      hass.areas = {north_porch: {name: 'North Porch'}};
      panel.hass = hass;
    }""")
    page.wait_for_function("panel._busy === false")
    page.evaluate("panel._selectRule('occupied', {screen: 'edit'})")
    page.locator("[data-editor-disclosure='rule-options'] > summary").click()
    return page


def test_search_entire_catalog_by_name_id_area_type_and_domain(editor):
    entity = editor.locator("[data-condition-field='entity']")
    trigger = editor.get_by_role("button", name="Find entity for Room motion")
    trigger.click()
    search = editor.get_by_role("combobox", name="Search entities")
    options = editor.get_by_role("listbox", name="Entities").get_by_role("option")
    result = options.filter(has_text="sensor.z_outdoor")
    assert options.count() == 24
    assert editor.get_by_text("Showing 24 of 1403 entities.", exact=False).is_visible()
    for query in (
        "Weather",
        "sensor.z_outdoor",
        "north porch",
        "thermometer",
        "sensor temperature",
    ):
        search.fill(query)
        if query == "sensor temperature":
            assert options.count() == 24
        else:
            assert result.is_visible()
    search.fill("north porch sensor")
    assert result.get_by_text("22.5 °C", exact=False).is_visible()
    assert entity.input_value() == "binary_sensor.motion"
    assert editor.evaluate("panel._dirty") is False
    search.press("ArrowDown")
    assert search.get_attribute("aria-activedescendant") == result.get_attribute("id")
    editor.evaluate("""async () => {
      window.search = panel.shadowRoot.querySelector('[role=combobox]');
      await panel._refreshWorld();
      await panel._validate({quiet: true});
    }""")
    assert editor.evaluate("window.search === panel.shadowRoot.activeElement")
    assert search.input_value() == "north porch sensor"
    search.press("Enter")
    assert entity.input_value() == "sensor.z_outdoor"
    assert editor.evaluate("panel._selectedRuleForm.conditions[0].entity") == "sensor.z_outdoor"
    assert (
        editor.evaluate("panel.shadowRoot.activeElement.dataset.focusKey")
        == "condition-0-entity-search"
    )
    assert "sensor.z_outdoor" in editor.evaluate("panel._candidateContents()")


def test_escape_keeps_manual_entity_id_and_restores_focus(editor):
    target = editor.locator("[data-intent-field='target']")
    assert target.input_value() == "light.desk"
    editor.get_by_role("button", name="Find entity for Desk lamp").click()
    search = editor.get_by_role("combobox", name="Search entities")
    search.fill("no entity has this name")
    assert editor.get_by_text("No matching entities", exact=True).is_visible()
    search.press("Escape")
    assert search.count() == 0
    assert (
        editor.evaluate("panel.shadowRoot.activeElement.dataset.focusKey")
        == "intent-0-target-search"
    )
    assert editor.evaluate("panel._dirty") is False
    target.fill("light.not_in_home_assistant")
    target.press("Tab")
    assert target.input_value() == "light.not_in_home_assistant"
    assert (
        editor.evaluate("panel._selectedRuleForm.intents[0].target")
        == "light.not_in_home_assistant"
    )


def test_picker_opens_near_viewport_bottom_and_accepts_touch(editor):
    editor.set_viewport_size({"width": 390, "height": 600})
    editor.evaluate("""() => {
      document.querySelector('#ha-scroll').style.height = '600px';
      const template = panel._selectedRuleForm.intents[0];
      panel._selectedRuleForm.intents = ['switch.first', 'switch.second'].map(target => ({
        ...template, target, fields: [{name: 'state', operator: 'value', value: 'on'}],
      }));
      panel._render({replaceEditor: true});
    }""")
    editor.get_by_role("button", name="2 switches").click()
    trigger = editor.locator("[data-intent-index='1'] [data-entity-picker-trigger]")
    trigger.evaluate("""node => {
      const scroller = document.querySelector('#ha-scroll');
      scroller.scrollTop += node.getBoundingClientRect().bottom - 575;
    }""")
    trigger.click()
    search = editor.get_by_role("combobox", name="Search entities")
    search.fill("north porch")
    option = editor.get_by_role("option").filter(has_text="sensor.z_outdoor")
    box = option.bounding_box()
    assert box is not None
    assert box["y"] >= 0 and box["y"] + box["height"] <= 600
    session = editor.context.new_cdp_session(editor)
    session.send("Emulation.setTouchEmulationEnabled", {"enabled": True})
    session.send(
        "Input.dispatchTouchEvent",
        {
            "type": "touchStart",
            "touchPoints": [{"x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2}],
        },
    )
    session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    assert editor.evaluate("panel._selectedRuleForm.intents.map(intent => intent.target)") == [
        "switch.first",
        "sensor.z_outdoor",
    ]
