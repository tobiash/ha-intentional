"""Browser coverage for the native dashboard card adjustment form."""

from tests import test_dashboard_card_browser as dashboard

page = dashboard.page
pytestmark = dashboard.pytestmark


def test_quick_adjust_keyboard_scope_and_resume_status(page):
    page.evaluate("""async () => {
      hass.user = {is_admin: true};
      payload.capabilities.quick_adjust = {'light.a': ['state', 'brightness_pct']};
      card.setConfig({display:'inline',language:'de',area:'living',domain:'light'});
      await card._refresh();
    }""")
    light = page.get_by_label("Leuchte", exact=True)
    light.select_option("light.a")
    assert page.get_by_text(
        "Eine manuelle Übersteuerung ist bereits aktiv.", exact=False
    ).is_visible()
    assert page.get_by_role("button", name="Anpassung anwenden").is_disabled()
    page.evaluate("""async () => {
      payload.targets[0].manual_override = null;
      payload.capabilities.resume_targets = [];
      const manual = {fields:['brightness_pct'], resume:'timed', remaining_ms:299000};
      hass.callService = async (...args) => {
        services.push(args);
        payload.targets[0].manual_override = manual;
        payload.capabilities.resume_targets = ['light.a'];
      };
      await card._refresh();
    }""")
    assert light.locator("option").count() == 2
    adjustment = page.get_by_label("Anpassung", exact=True)
    light.focus()
    page.keyboard.press("Tab")
    assert adjustment.evaluate("(el) => el.getRootNode().activeElement === el")
    adjustment.select_option("brightness")
    brightness = page.get_by_label("Helligkeit (%)", exact=True)
    brightness.fill("38")
    page.get_by_label("Dauer", exact=True).select_option("5")
    page.get_by_role("button", name="Anpassung anwenden").press("Enter")
    page.get_by_text("Anpassung gesendet.", exact=False).wait_for()
    assert page.evaluate("services") == [
        [
            "intentional",
            "fire",
            {
                "target": "light.a",
                "brightness_pct": 38,
                "ttl": 300,
                "resume": "timed",
                "dashboard_scope": {"area": "living", "domain": "light"},
            },
        ]
    ]
    assert page.get_by_text("299 s", exact=False).is_visible()
    assert page.get_by_role("button", name="Anpassung anwenden").is_disabled()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_quick_adjust_blocks_stale_or_unauthorized_requests(page):
    page.evaluate("""async () => {
      payload.targets[0].manual_override = null;
      payload.capabilities.quick_adjust = {'light.a': ['state']};
      card.setConfig({display:'inline',area:'living'});
      await card._refresh();
    }""")
    page.get_by_role("heading", name="Automation").wait_for()
    assert page.get_by_label("Light", exact=True).count() == 0
    page.evaluate("hass.user = {is_admin: true}; card._refresh()")
    page.get_by_label("Light", exact=True).select_option("light.a")
    assert page.get_by_label("Adjustment", exact=True).locator("option").count() == 3
    page.get_by_label("Adjustment", exact=True).select_option("off")
    page.get_by_label("Duration", exact=True).select_option("15")
    page.evaluate("hass.callApi = async () => {throw Error('offline')}; card._refresh()")
    assert page.get_by_role("button", name="Apply adjustment").is_disabled()
    page.evaluate("card._applyAdjustment()")
    assert page.evaluate("services") == []


def test_quick_adjust_choices_follow_current_advertised_fields(page):
    page.evaluate("""async () => {
      hass.user = {is_admin: true};
      payload.targets[0].manual_override = null;
      payload.capabilities.quick_adjust = {'light.a': ['state']};
      card.setConfig({display:'inline',area:'living'});
      await card._refresh();
    }""")
    page.get_by_label("Light", exact=True).select_option("light.a")
    adjustment = page.get_by_label("Adjustment", exact=True)
    adjustment.select_option("off")
    page.get_by_label("Duration", exact=True).select_option("5")
    apply = page.get_by_role("button", name="Apply adjustment")
    assert apply.is_enabled()

    page.evaluate("""async () => {
      payload.capabilities.quick_adjust = {'light.a': ['brightness_pct']};
      await card._refresh();
    }""")
    assert adjustment.locator("option").evaluate_all("(options) => options.map(o => o.value)") == [
        "",
        "brightness",
    ]
    assert apply.is_disabled()
    adjustment.select_option("brightness")
    page.get_by_label("Brightness (%)", exact=True).fill("35")
    apply.click()
    assert page.evaluate("services[0][2].brightness_pct") == 35
