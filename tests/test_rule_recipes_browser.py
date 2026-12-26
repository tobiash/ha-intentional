"""Exercise starter recipes in Chromium and load their exact YAML with the engine."""

import pytest
import yaml

from intentional.yaml_loader import load_rules_from_string
from tests.test_frontend_browser import page, pytestmark  # noqa: F401


@pytest.mark.parametrize(
    ("recipe", "label", "trigger", "condition", "payload"),
    [
        ("motion", "Motion or occupancy sensor", "binary_sensor.motion", "on", {"state": "on"}),
        ("darkness", "Illuminance sensor", "sensor.lux", {"lt": 23}, {"state": "on"}),
        ("tv", "TV", "media_player.tv", "on", {"brightness_pct": {"max": 23}}),
    ],
)
def test_recipe_fills_disabled_draft_and_requires_review(page, recipe, label, trigger, condition, payload):  # noqa: F811
    original = "# Keep this comment\nrules:\n  - id: new-rule-2 # Keep this too\n    while:\n      binary_sensor.motion: on\n    intent:\n      light.desk: {state: on}\n"
    page.evaluate(
        """source => {
          rules = source;
          const previous = api;
          window.writes = [];
          window.api = async (method, path, data) => {
            if (path === 'rules/document' && method === 'PUT') {
              writes.push(data);
              rules = data.contents;
              return {contents: rules, generation: 'g2'};
            }
            if (path === 'rules/document') return {contents: rules, generation: 'g1'};
            if (path === 'preview') return {valid: true, preview: []};
            return previous(method, path, data);
          };
          Object.assign(hass.states, {
            'light.dim': {state: 'off', attributes: {supported_color_modes: ['rgbw']}},
            'light.toggle': {state: 'on', attributes: {supported_color_modes: ['onoff'], brightness: 128}},
            'light.other': {state: 'on', attributes: {supported_color_modes: ['unknown']}},
            'sensor.lux': {state: '12', attributes: {device_class: 'illuminance', unit_of_measurement: 'lx'}},
            'sensor.wrong_unit': {state: '12', attributes: {device_class: 'illuminance', unit_of_measurement: 'fc'}},
            'sensor.no_reading': {state: 'unavailable', attributes: {device_class: 'illuminance', unit_of_measurement: 'lx'}},
            'binary_sensor.door': {state: 'on', attributes: {device_class: 'door'}},
            'media_player.tv': {state: 'on', attributes: {device_class: 'tv'}},
            'media_player.speaker': {state: 'on', attributes: {device_class: 'speaker'}},
          });
          panel.hass = hass;
        }""",
        original,
    )
    page.get_by_role("button", name="Create rule", exact=True).click()
    summary = page.locator("[data-editor-disclosure=recipes] > summary")
    summary.focus()
    summary.press("Enter")
    page.get_by_label("Recipe", exact=True).select_option(recipe)
    trigger_select = page.get_by_label(label, exact=True)
    assert trigger_select.locator("option").evaluate_all("options => options.map(o => o.value)") == ["", trigger]
    trigger_select.select_option(trigger)
    light_select = page.get_by_label("Dimmable light" if recipe == "tv" else "Light", exact=True)
    if recipe == "tv":
        assert light_select.locator("option").evaluate_all("options => options.map(o => o.value)") == ["", "light.dim"]
    light_select.select_option("light.dim")
    if recipe != "motion":
        page.locator("[data-recipe-amount]").fill("23")
    page.get_by_role("button", name="Fill rule draft").press("Enter")

    candidate = page.evaluate("panel._candidateContents()")
    assert candidate.startswith(original)
    new_rule = list(yaml.safe_load_all(candidate))[-1][0]
    assert new_rule["id"] == "new-rule-3"
    assert new_rule["enabled"] is False
    assert new_rule["while"] == {trigger: condition}
    assert new_rule["intent"] == {"light.dim": payload}

    loaded = {rule.id: rule for rule in load_rules_from_string(candidate)}
    assert set(loaded) == {"new-rule-2", "new-rule-3"}
    assert loaded["new-rule-3"].enabled is False
    assert page.evaluate("writes") == []
    page.get_by_role("button", name="Review changes").click()
    apply = page.get_by_role("button", name="Apply changes")
    assert apply.is_enabled()
    assert page.evaluate("writes") == []
    apply.click()
    page.wait_for_function("writes.length === 1")
    assert page.evaluate("writes[0].contents") == candidate
    assert page.evaluate("writes[0].expected_generation") == "g1"


def test_cancel_recipe_replacement_keeps_draft(page):  # noqa: F811
    page.evaluate("panel.hass = hass")
    page.get_by_role("button", name="Create rule", exact=True).click()
    page.get_by_label("Reason", exact=False).fill("Keep my draft")
    before = page.evaluate("panel._candidateContents()")
    page.get_by_text("Starter recipes", exact=True).click()
    page.get_by_label("Motion or occupancy sensor").select_option("binary_sensor.motion")
    page.get_by_label("Light", exact=True).select_option("light.desk")
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.get_by_role("button", name="Fill rule draft").click()
    assert page.evaluate("panel._candidateContents()") == before


@pytest.mark.parametrize("open_on_update", [True, False])
def test_recipe_refresh_preserves_draft_and_selection(page, open_on_update):  # noqa: F811
    page.evaluate("panel.hass = hass")
    page.get_by_role("button", name="Create rule", exact=True).click()
    page.get_by_label("Reason", exact=False).fill("Keep my draft")
    before = page.evaluate("panel._candidateContents()")
    summary = page.get_by_text("Starter recipes", exact=True)
    summary.click()
    trigger = page.get_by_label("Motion or occupancy sensor")
    trigger.select_option("binary_sensor.motion")
    light = page.get_by_label("Light", exact=True)
    light.select_option("light.desk")
    if open_on_update:
        trigger.focus()
    else:
        summary.click()
    page.evaluate("""() => {
      panel.hass = {...hass, states: {...hass.states,
        'binary_sensor.motion': {...hass.states['binary_sensor.motion'], state: 'unavailable'},
        'binary_sensor.replacement': {state: 'on', attributes: {device_class: 'occupancy'}},
      }};
    }""")
    if open_on_update:
        assert trigger.evaluate("node => node === node.getRootNode().activeElement")
    else:
        summary.click()
    page.get_by_text("An entity is no longer eligible.", exact=False).wait_for()
    assert trigger.input_value() == ""
    assert light.input_value() == "light.desk"
    assert trigger.locator("option").evaluate_all("options => options.map(o => o.value)") == [
        "", "binary_sensor.replacement",
    ]
    trigger.select_option("binary_sensor.replacement")
    assert page.evaluate("panel._candidateContents()") == before
    assert page.evaluate("panel._dirty")


def test_create_rule_keyboard_navigation_at_320px(page):  # noqa: F811
    page.set_viewport_size({"width": 320, "height": 800})
    page.evaluate("""() => {
      window.recipeScans = 0;
      const choices = panel._recipeChoices;
      panel._recipeChoices = function (...args) {
        recipeScans++;
        return choices.apply(this, args);
      };
      panel.hass = hass;
    }""")
    create = page.get_by_role("button", name="Create rule", exact=True)
    create.wait_for()
    assert create.count() == 1
    assert create.evaluate("node => Boolean(node.closest('.device-entry'))")
    create.press("Enter")
    summary = page.get_by_text("Starter recipes", exact=True)
    assert summary.evaluate("node => node === node.getRootNode().activeElement")
    page.evaluate("panel._render({replaceEditor: true})")
    assert page.evaluate("recipeScans") == 0
    page.keyboard.press("Enter")
    page.keyboard.press("Tab")
    recipe = page.get_by_label("Recipe", exact=True)
    assert recipe.evaluate("node => node === node.getRootNode().activeElement")
    trigger = page.get_by_label("Motion or occupancy sensor")
    trigger.locator('option[value="binary_sensor.motion"]').wait_for(state="attached")
    assert trigger.locator("option").evaluate_all("options => options.map(o => o.value)") == [
        "", "binary_sensor.motion",
    ]
    assert page.evaluate("document.documentElement.scrollWidth <= 320")
    page.get_by_label("Reason", exact=False).fill("Keep my draft")
    before = page.evaluate("panel._candidateContents()")
    page.once("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="All rules").press("Enter")
    assert create.evaluate("node => node === node.getRootNode().activeElement")
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.keyboard.press("Enter")
    assert create.evaluate("node => node === node.getRootNode().activeElement")
    page.get_by_role("button", name="Continue editing").press("Enter")
    assert page.evaluate("panel._candidateContents()") == before


def test_create_rule_waits_for_document_and_recovers_after_reload(page):  # noqa: F811
    page.evaluate("""() => {
      const original = api;
      window.api = (method, path, data) => path === 'rules/document'
        ? new Promise((_, reject) => { window.rejectDocument = reject; })
        : original(method, path, data);
      window.restoreApi = () => { window.api = original; };
      panel.hass = hass;
    }""")
    create = page.get_by_role("button", name="Create rule", exact=True)
    create.wait_for()
    assert create.is_disabled()
    page.evaluate("rejectDocument(new Error('Document unavailable'))")
    page.get_by_role("heading", name="Could not load your rules").wait_for()
    assert create.is_disabled()
    page.evaluate("restoreApi()")
    page.get_by_role("button", name="Reload").click()
    create.click()
    page.get_by_role("heading", name="New rule").wait_for()
