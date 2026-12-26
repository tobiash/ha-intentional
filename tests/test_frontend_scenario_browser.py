"""Browser regressions for scenario authoring with the local simulation engine."""

import asyncio
from concurrent.futures import ThreadPoolExecutor

import pytest

from intentional.engine import Engine
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string
from tests.test_frontend_browser import CHROMIUM
from tests.test_frontend_browser import page as browser_page

page = browser_page

pytestmark = pytest.mark.skipif(not CHROMIUM, reason="system Chromium is required")


@pytest.fixture
def scenario(page):
    requests = []

    def simulate(body):
        requests.append(body)
        engine = Engine(clock_fn=lambda: 0, selector_resolver=lambda _selector: [])
        engine.load_rules(load_rules_from_string(body["contents"]))
        steps = asyncio.run(
            simulate_timeline(engine, body["timeline"], selector_memberships=body.get("selectors"))
        )
        return {"valid": True, "steps": steps, "errors": []}

    with ThreadPoolExecutor(max_workers=1) as executor:
        page.expose_function("simulateScenario", lambda body: executor.submit(simulate, body).result())
        page.evaluate("""() => {
          const originalApi = api;
          window.api = (method, path, body) => path === 'simulate'
            ? window.simulateScenario(body) : originalApi(method, path, body);
          panel.hass = hass;
        }""")
        page.wait_for_function("panel._busy === false")
        page.evaluate("panel._selectRule('occupied', {screen: 'edit'}); panel._showYamlRule()")
        page.get_by_text("Simulation and history", exact=True).click()
        yield requests


def test_discarding_draft_clears_its_simulation_result(page, scenario):
    editor = page.locator("textarea.yaml-editor")
    editor.fill(editor.input_value().replace("brightness_pct: 60", "brightness_pct: 30"))
    page.get_by_role("button", name="Add condition input").click()
    page.get_by_role("textbox", name="Entity ID").fill("binary_sensor.motion")
    page.get_by_role("textbox", name="Value", exact=True).fill("on")

    run = page.get_by_role("button", name="Run Simulation")
    run.click()
    page.wait_for_function("!panel._busy")
    assert page.evaluate("panel._simulationError") == ""
    step = page.get_by_text("Step 1 · 0 ms · 1 Targets", exact=True)
    step.click()
    assert page.get_by_role("cell", name='"brightness_pct":30', exact=False).is_visible()

    page.once("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="Document YAML", exact=True).click()
    assert "brightness_pct: 60" in editor.input_value()
    page.get_by_text("Simulation and history", exact=True).click()
    assert step.count() == 0
    assert page.get_by_text("Raw simulation JSON", exact=True).count() == 0

    run.click()
    step.wait_for()
    step.click()
    assert page.get_by_role("cell", name='"brightness_pct":60', exact=False).is_visible()
    assert len(scenario) == 2


def test_malformed_advance_is_rejected_before_it_reaches_the_engine(page, scenario):
    advance = page.get_by_role("spinbutton", name="Advance (ms)")
    advance.press("-")
    assert advance.evaluate("input => input.validity.badInput")
    assert advance.input_value() == ""

    run = page.get_by_role("button", name="Run Simulation")
    run.click()
    assert page.get_by_role("alert").get_by_text("enter a non-negative whole number").is_visible()
    assert scenario == []

    advance.fill("1500")
    run.click()
    page.wait_for_function("!panel._busy")
    assert page.evaluate("panel._simulationError") == ""
    page.get_by_text("Step 1 · 1500 ms · 0 Targets", exact=True).wait_for()
    assert [request["timeline"] for request in scenario] == [[{"advance_ms": 1500}]]

    advance.fill("")
    run.click()
    page.get_by_text("Step 1 · 0 ms · 0 Targets", exact=True).wait_for()
    assert scenario[-1]["timeline"] == [{}]
