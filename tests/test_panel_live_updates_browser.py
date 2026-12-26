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


def test_recipe_picker_updates_in_place_during_live_refresh(page):  # noqa: F811
    page.clock.install()
    page.evaluate("""() => {
      const connection = {subscribeMessage: async (cb) => {
        window.invalidate = cb;
        return () => {};
      }};
      window.worldReads = 0;
      const original = api;
      window.api = (method, path, data) => {
        if (path === 'world') worldReads++;
        return original(method, path, data);
      };
      window.connectedHass = {...hass, connection};
      panel.hass = connectedHass;
    }""")
    page.wait_for_function("window.invalidate && !panel._busy")
    page.clock.run_for(1000)
    page.get_by_text("Create or import", exact=True).click()
    page.get_by_role("button", name="Create Rule", exact=True).click()
    page.get_by_label("Reason", exact=False).fill("Keep my draft")
    page.get_by_text("Starter recipes", exact=True).click()
    trigger = page.get_by_label("Motion or occupancy sensor")
    trigger.select_option("binary_sensor.motion")
    light = page.get_by_label("Light", exact=True)
    light.select_option("light.desk")
    trigger.focus()
    page.evaluate("""() => {
      window.before = {worldReads, draft: panel._candidateContents(),
        trigger: panel.shadowRoot.activeElement};
      panel.hass = {...connectedHass, states: {...connectedHass.states,
        'binary_sensor.motion': {...connectedHass.states['binary_sensor.motion'], state: 'unavailable'},
        'binary_sensor.replacement': {state: 'on', attributes: {device_class: 'occupancy'}},
      }};
      invalidate({});
    }""")
    page.clock.run_for(300)
    assert page.evaluate("worldReads - before.worldReads") == 1
    assert trigger.evaluate("node => node === before.trigger && node === node.getRootNode().activeElement")
    assert trigger.input_value() == ""
    assert light.input_value() == "light.desk"
    assert trigger.locator("option").evaluate_all("options => options.map(o => o.value)") == [
        "", "binary_sensor.replacement",
    ]
    assert page.evaluate("panel._candidateContents() === before.draft && panel._dirty")


def test_push_during_initial_alert_read_queues_one_follow_up(page):  # noqa: F811
    page.clock.install()
    page.evaluate("""() => {
      window.alertReads = 0;
      const original = api;
      window.api = (method, path, data) => {
        if (path !== 'alerts?scope=current') return original(method, path, data);
        if (++alertReads === 1) return new Promise(resolve => { window.releaseAlerts = resolve; });
        return {alerts: [], resolved_total: 9};
      };
      panel.hass = {...hass, connection: {subscribeMessage: async (cb) => {
        window.invalidate = cb;
        return () => {};
      }}};
    }""")
    page.wait_for_function("window.invalidate && !panel._busy")
    page.get_by_role("button", name="Alerts", exact=True).click()
    page.wait_for_function("Boolean(window.releaseAlerts)")
    page.evaluate("for (let i = 0; i < 10; i++) invalidate({})")
    page.clock.run_for(1000)
    assert page.evaluate("alertReads") == 1
    page.evaluate("releaseAlerts({alerts: [], resolved_total: 1})")
    page.clock.run_for(1000)
    assert page.evaluate("[alertReads, panel._resolvedAlertTotal]") == [2, 9]


def test_failed_subscription_retries_on_ready_and_on_timer(page):  # noqa: F811
    page.clock.install()
    page.evaluate("""() => {
      window.attempts = 0;
      window.connection = new EventTarget();
      connection.subscribeMessage = async (receive) => {
        if (++attempts < 3) throw Error('transient failure');
        receive({});
        return () => {};
      };
      panel.hass = {...hass, connection};
    }""")
    page.wait_for_function("attempts === 1")
    page.clock.run_for(1000)
    page.evaluate("""() => {
      connection.dispatchEvent(new Event('ready'));
      connection.dispatchEvent(new Event('ready'));
    }""")
    page.clock.run_for(1000)
    assert page.evaluate("attempts") == 2
    page.clock.run_for(15000)
    assert page.evaluate("[attempts, panel._live.subscribed]") == [3, True]
    page.evaluate("connection.dispatchEvent(new Event('ready'))")
    page.clock.run_for(30000)
    assert page.evaluate("attempts") == 3
