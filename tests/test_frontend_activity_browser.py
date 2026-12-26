"""Browser coverage for the admin-only device activity timeline."""

import pytest

from tests.test_frontend_browser import CHROMIUM
from tests.test_frontend_browser import page as browser_page

page = browser_page
pytestmark = pytest.mark.skipif(not CHROMIUM, reason="system Chromium is required")


@pytest.fixture
def devices(page):
    page.evaluate("""() => {
      const original = api;
      window.activityRequests = [];
      window.activityResponse = () => ({
        count: 4, capacity: 1024, persistent: false,
        events: [
          {kind: 'manual_override', source: 'manual'},
          {kind: 'service_denied_target_policy', policy_code: 'observe_only'},
          {kind: 'service_applied', withdraw: true, source: 'rule', rule_id: '<old-rule>'},
          {kind: 'withdraw_cancelled_user_change', withdraw: true},
        ].map((event, index) => ({timestamp_ms: Date.now() - index, target: 'light.desk',
          private_value: 'sensitive payload', ...event})),
      });
      window.api = (method, path, body) => {
        if (!path.startsWith('decision_log?')) return original(method, path, body);
        activityRequests.push(Object.fromEntries(new URLSearchParams(path.split('?')[1])));
        return activityResponse();
      };
      panel.hass = {...hass, user: {id: 'admin', is_admin: true}};
    }""")
    page.get_by_role("button", name="Browse devices").click()


def test_filters_and_historical_explanations(page, devices):
    assert page.evaluate("activityRequests") == []
    page.get_by_role("button", name="All device activity").click()
    page.get_by_text("Manual override captured", exact=True).wait_for()
    assert page.get_by_text("Target policy allows observation only", exact=False).is_visible()
    assert page.get_by_text("Previous primary cause · Rule <old-rule>").is_visible()
    assert page.get_by_text("A user change cancelled withdrawal").is_visible()
    assert page.get_by_text("sensitive payload").count() == 0
    assert "since_ms" in page.evaluate("activityRequests[0]")
    assert "target" not in page.evaluate("activityRequests[0]")

    page.get_by_role("textbox", name="Target entity ID").fill("light.retired")
    page.get_by_label("Time range").select_option("")
    page.evaluate("window.activityResponse = () => ({count: 0, capacity: 1024, persistent: true, events: []})")
    page.get_by_role("button", name="Update activity").click()
    page.get_by_text("No recorded activity matches these filters.").wait_for()
    assert page.evaluate("activityRequests.at(-1)") == {"target": "light.retired", "limit": "500"}

    page.get_by_role("button", name="Back to devices").click()
    page.locator("summary").get_by_text("Desk lamp", exact=True).click()
    entry = page.get_by_role("button", name="Activity for light.desk")
    entry.click()
    page.get_by_text("No recorded activity matches these filters.").wait_for()
    assert page.evaluate("activityRequests.at(-1).target") == "light.desk"
    page.get_by_role("button", name="Back to devices").click()
    assert entry.evaluate("node => node.getRootNode().activeElement === node")


def test_failed_refresh_and_permission_changes(page, devices):
    page.get_by_role("button", name="All device activity").click()
    page.get_by_text("Manual override captured", exact=True).wait_for()
    page.evaluate("() => { window.activityResponse = () => Promise.reject({status: 503, message: 'private error'}); }")
    page.get_by_role("button", name="Update activity").click()
    page.get_by_role("alert").get_by_text("Showing the previous results.", exact=False).wait_for()
    assert page.get_by_text("private error").count() == 0

    page.evaluate("() => { window.activityResponse = () => Promise.reject({status: 403}); }")
    page.get_by_role("button", name="Update activity").click()
    page.get_by_role("alert").get_by_text("administrator access", exact=False).wait_for()
    assert page.get_by_text("Manual override captured").count() == 0

    page.evaluate("() => { window.activityResponse = () => new Promise(resolve => {window.releaseActivity = resolve}); }")
    page.get_by_role("button", name="Update activity").click()
    page.get_by_text("Loading activity…").wait_for()
    page.evaluate("""() => {
      panel.hass = {...hass, user: {id: 'viewer', is_admin: false}};
      releaseActivity({capacity: 1024, persistent: false, events: [{target: 'light.private'}]});
    }""")
    assert page.get_by_role("heading", name="Devices", exact=True).is_visible()
    assert page.get_by_role("button", name="All device activity").count() == 0
    assert page.get_by_text("light.private").count() == 0
    assert page.evaluate("panel._activity") is None


def test_latest_filter_wins_and_capped_results_are_disclosed(page, devices):
    page.set_viewport_size({"width": 360, "height": 720})
    page.evaluate("""() => {
      window.pendingActivity = [];
      window.activityResponse = () => new Promise(resolve => pendingActivity.push(resolve));
    }""")
    page.get_by_role("button", name="All device activity").click()
    page.get_by_role("textbox", name="Target entity ID").fill("light.desk")
    page.get_by_role("button", name="Update activity").click()
    page.evaluate("""() => {
      const row = {timestamp_ms: Date.now(), kind: 'cause_changed', target: 'light.desk',
        rule_id: 'a'.repeat(128), source: 'rule'};
      pendingActivity[1]({capacity: 1024, persistent: false, events: Array(500).fill(row)});
      pendingActivity[0]({capacity: 1024, persistent: false, events: [{...row, target: 'light.old'}]});
    }""")
    page.get_by_text("Older matches may be omitted.", exact=False).wait_for()
    assert page.get_by_text("light.old", exact=True).count() == 0
    assert page.get_by_role("listitem").count() == 500
    assert page.locator(".activity").evaluate("node => node.scrollWidth <= node.clientWidth")


def test_navigation_between_activity_and_rule_inspection(page, devices):
    page.evaluate("""() => {
      const original = api;
      window.inspectionRequests = [];
      window.api = (method, path, body) => {
        if (path !== 'validate') return original(method, path, body);
        inspectionRequests.push(body);
        return {inspection: [{id: 'occupied', rule_id: 'occupied', enabled: true,
          target: 'light.desk', inputs: ['binary_sensor.motion'], modifiers: []}]};
      };
    }""")
    activity_entry = page.get_by_role("button", name="All device activity")
    activity_entry.press("Enter")
    page.get_by_text("Manual override captured", exact=True).wait_for()
    assert page.get_by_role("heading", name="Device activity").evaluate(
        "node => node === node.getRootNode().activeElement"
    )
    page.get_by_role("button", name="Back to devices").press("Enter")
    assert activity_entry.evaluate("node => node === node.getRootNode().activeElement")

    page.get_by_role("button", name="All rules").press("Enter")
    devices_entry = page.get_by_role("button", name="Browse devices")
    assert devices_entry.evaluate("node => node === node.getRootNode().activeElement")
    assert page.get_by_text("Manual override captured").count() == 0
    assert page.evaluate("inspectionRequests") == []

    inspector_entry = page.get_by_role("button", name="Inspect rules")
    inspector_entry.press("Enter")
    page.get_by_text("binary_sensor.motion → occupied → light.desk", exact=False).wait_for()
    assert page.get_by_role("heading", name="Rule inspection").evaluate(
        "node => node === node.getRootNode().activeElement"
    )
    assert activity_entry.count() == 0
    assert page.evaluate("inspectionRequests[0].inspection === true")
    page.get_by_role("button", name="All rules").press("Enter")
    assert inspector_entry.evaluate("node => node === node.getRootNode().activeElement")

    devices_entry.press("Enter")
    page.get_by_role("heading", name="Devices", exact=True).wait_for()
    assert page.evaluate("activityRequests.length") == 1
    assert page.evaluate("inspectionRequests.length") == 1
    assert page.get_by_text("Manual override captured").count() == 0
    activity_entry.press("Enter")
    page.get_by_text("Manual override captured", exact=True).wait_for()
    assert page.evaluate("activityRequests.length") == 2


def test_policy_recovery_describes_cleared_denial(page, devices):
    page.evaluate("""() => {
      const row = {timestamp_ms: Date.now(), kind: 'service_target_policy_recovered',
        target: 'light.desk', policy_code: 'observe_only'};
      window.activityResponse = () => ({capacity: 1024, persistent: false,
        events: [row, {...row, withdraw: true}]});
    }""")
    page.get_by_role("button", name="All device activity").click()
    page.get_by_text("Service call policy denial cleared", exact=True).wait_for()
    assert page.get_by_text("Withdrawal policy denial cleared", exact=True).is_visible()
    assert page.get_by_text("Target policy allows observation only", exact=False).count() == 0
    assert page.get_by_text("resume", exact=False).count() == 0
