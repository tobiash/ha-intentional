"""Deterministic request counts and lifecycle checks in Chromium."""

from tests.test_frontend_browser import page, pytestmark  # noqa: F401


def test_busy_and_idle_hass_have_equal_world_request_counts(page):  # noqa: F811
    page.clock.install()
    page.evaluate("""() => {
      window.worldReads = 0;
      const original = api;
      window.api = (method, path, data) => {
        if (path === 'world') worldReads++;
        return original(method, path, data);
      };
      window.connection = new EventTarget();
      connection.subscribeMessage = async (receive, message) => {
        if (message.type !== 'intentional/subscribe_panel') throw new Error('unexpected command');
        window.invalidate = () => receive({});
        invalidate();
        return () => { window.unsubscribed = true; };
      };
      window.connectedHass = {...hass, connection, user: {id: 'admin', is_admin: true}};
      panel.hass = connectedHass;
    }""")
    page.wait_for_function("window.invalidate && !panel._busy")
    page.clock.run_for(1000)
    page.evaluate("window.before = worldReads")
    page.clock.run_for(25000)
    assert page.evaluate("worldReads - before") == 0
    page.evaluate("""() => {
      window.before = worldReads;
      window.traffic = setInterval(() => {
        panel.hass = {...connectedHass, states: {...connectedHass.states}};
      }, 100);
    }""")
    page.clock.run_for(25000)
    page.evaluate("clearInterval(traffic)")
    assert page.evaluate("worldReads - before") == 0

    page.evaluate("""() => {
      window.before = worldReads;
      panel._selectRule('occupied', {screen: 'edit'});
      window.editor = panel.shadowRoot.querySelector('[data-field="notes"]');
      editor.value = 'Private draft';
      editor.dispatchEvent(new Event('input', {bubbles: true}));
      editor.focus();
      for (let i = 0; i < 20; i++) invalidate();
    }""")
    page.clock.run_for(300)
    assert page.evaluate("worldReads - before") == 1
    assert page.evaluate("editor.isConnected && editor.value === 'Private draft'")

    page.evaluate("""() => {
      window.before = worldReads;
      connection.dispatchEvent(new Event('disconnected'));
      connection.dispatchEvent(new Event('ready'));
      invalidate();
    }""")
    page.clock.run_for(300)
    assert page.evaluate("worldReads - before") == 1

    page.evaluate("""() => {
      panel.hass = {...connectedHass, user: {id: 'other', is_admin: true}};
      window.before = worldReads;
      invalidate();
    }""")
    page.clock.run_for(1000)
    assert page.evaluate("unsubscribed && worldReads === before")
    assert page.get_by_text("Reopen Intentional after changing accounts.").is_visible()
    assert not page.evaluate("panel.shadowRoot.querySelector('[data-field=notes]')")
    page.evaluate("panel.hass = connectedHass")
    assert page.evaluate("panel.shadowRoot.querySelector('[data-field=notes]').value") == "Private draft"
    page.evaluate("panel.style.display = 'none'")
    page.wait_for_function("!panel._live")
    page.clock.run_for(60000)
    assert page.evaluate("worldReads === before")
    page.evaluate("panel.style.display = ''")
    page.wait_for_function("panel._live")
    page.evaluate("panel.remove()")
    page.clock.run_for(60000)
    assert page.evaluate("worldReads === before")


def test_subscription_failure_and_timer_refresh_without_hass_traffic(page):  # noqa: F811
    page.clock.install()
    page.evaluate("""() => {
      window.worldReads = 0;
      const original = api;
      window.api = (method, path, data) => {
        if (path === 'world') worldReads++;
        return original(method, path, data);
      };
      panel.hass = {...hass, connection: {subscribeMessage: async () => { throw Error('unsupported'); }}};
    }""")
    page.wait_for_function("panel._live && !panel._busy")
    page.clock.run_for(1000)
    page.evaluate("window.before = worldReads")
    page.clock.run_for(16000)
    assert page.evaluate("worldReads - before") == 1

    page.evaluate("""async () => {
      world.authored_rules[0].for_remaining_ms = 30000;
      await panel._refreshWorld();
      window.before = worldReads;
    }""")
    page.clock.run_for(6000)
    assert page.evaluate("worldReads - before") == 1


def test_live_refresh_targets_only_visible_workspace(page):  # noqa: F811
    page.clock.install()
    page.evaluate("""() => {
      window.paths = [];
      const original = api;
      window.api = (method, path, data) => {
        paths.push(path);
        return original(method, path, data);
      };
      panel.hass = {...hass, connection: {subscribeMessage: async (cb) => {
        window.invalidate = cb;
        return () => {};
      }}};
    }""")
    page.wait_for_function("window.invalidate && !panel._busy")
    page.get_by_role("button", name="Alerts", exact=True).click()
    page.clock.run_for(300)
    page.evaluate("paths.length = 0; invalidate({})")
    page.clock.run_for(300)
    assert page.evaluate("paths") == ["alerts?scope=current"]
    page.get_by_role("button", name="Alert policy", exact=True).click()
    page.evaluate("paths.length = 0; invalidate({})")
    page.clock.run_for(60000)
    assert page.evaluate("paths.filter(path => path === 'world' || path === 'alerts?scope=current')") == []
