"""Browser coverage for shared target values and individual exceptions."""

import yaml

from tests.test_frontend_browser import page as page
from tests.test_frontend_browser import pytestmark as pytestmark


def test_grouped_targets_stay_independent_when_values_match(page):
    page.set_viewport_size({"width": 390, "height": 790})
    switches = {f"switch.camera_{index}": {"state": index < 11} for index in range(13)}
    selects = {
        f"select.camera_{index}_mode": {"option": "auto", "ttl": "30s"}
        for index in range(4)
    }
    intent = {**switches, **selects}
    rule = {
        "id": "camera-settings",
        "reason": "Set camera monitoring while away",
        "while": {"binary_sensor.motion": "on"},
        "after": "5s",
        "hold": {"after": "1m"},
        "intent": intent,
    }
    page.evaluate(
        """({contents, rule}) => {
          const previous = api;
          window.api = (method, path, data) => path === 'rules/document'
            ? Promise.resolve({contents, generation: 'cameras', authored_rules: [{id: rule.id, definition: rule}]})
            : previous(method, path, data);
          world.authored_rules = [{rule_id: rule.id, active: true}];
          world.targets = [];
          Object.keys(rule.intent).forEach((id, index) => {
            hass.states[id] = {state: 'unknown', attributes: {
              friendly_name: id.startsWith('switch.') ? `Camera ${index + 1} switch` : `Camera ${index - 12} mode`,
              options: id.startsWith('select.') ? ['auto', 'manual', '5'] : undefined,
            }};
          });
          panel.hass = hass;
        }""",
        {"contents": yaml.safe_dump([rule], sort_keys=False), "rule": rule},
    )
    page.locator("[data-rule-id='camera-settings']").click()
    page.get_by_role("button", name="Edit rule", exact=True).click()

    def candidate():
        return yaml.safe_load(page.evaluate("panel._candidateContents()"))[0]

    panel_groups = page.locator("[data-target-group]")
    assert panel_groups.count() == 3
    assert page.locator("[data-intent-index]").count() == 0
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    review = page.get_by_role("button", name="Review changes")
    assert review.bounding_box()["y"] + review.bounding_box()["height"] < 790
    shared = page.get_by_role("combobox", name="Change 11 switches", exact=True)
    shared.focus()
    shared.select_option("off")
    assert shared.evaluate("node => node.getRootNode().activeElement === node")
    assert panel_groups.count() == 3
    edited = candidate()
    assert all(edited["intent"][entity]["state"] is False for entity in switches)
    shared.select_option("on")
    assert candidate() == rule

    modes = page.get_by_role("combobox", name="Change 4 selectors", exact=True)
    modes.select_option("5")
    edited = candidate()
    assert list(edited["intent"]) == list(intent)
    assert all(edited["intent"][entity] == {"option": "5", "ttl": "30s"} for entity in selects)
    assert edited["after"] == "5s"
    assert edited["hold"] == {"after": "1m"}

    toggle = page.get_by_role("button", name="11 switches", exact=True)
    toggle.click()
    assert toggle.get_attribute("aria-expanded") == "true"
    assert page.locator(".target-group-members [data-intent-field='target']").count() == 11
    assert page.locator(".target-group-members [data-intent-field='target']").first.input_value() == "switch.camera_0"
    state = page.locator("[data-focus-key='intent-0-field-0-value']")
    state.fill("off")
    state.press("Tab")
    exception = page.get_by_role("button", name="Camera 1 switch", exact=True)
    assert exception.get_attribute("aria-expanded") == "true"
    assert page.get_by_role("button", name="10 switches", exact=True).get_attribute("aria-expanded") == "true"
    assert page.get_by_role("button", name="2 switches", exact=True).get_attribute("aria-expanded") == "false"
    assert page.locator("[data-focus-key='intent-0-field-0-value']").input_value() == "off"
    assert candidate()["intent"]["switch.camera_0"]["state"] is False
    assert candidate()["intent"]["switch.camera_1"]["state"] is True
    page.get_by_role("combobox", name="Change 10 switches", exact=True).select_option("off")
    page.get_by_role("combobox", name="Change 10 switches", exact=True).select_option("on")
    assert candidate()["intent"]["switch.camera_0"]["state"] is False
    exception.click()
    assert page.locator("[data-focus-key='intent-0-field-0-value']").count() == 0
