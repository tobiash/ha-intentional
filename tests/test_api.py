"""Tests for the Intentional HTTP API.

We test the API view classes directly by mounting them in a
minimal aiohttp app — no real Home Assistant instance required.

What we test:

- The view classes construct without error
- The URL patterns match what the API documentation claims
- Helper functions (path lookups, error formatting) work
- View classes have the correct HA flags (requires_auth, etc.)

Why we don't test the full request lifecycle here
------------------------------------------------

Testing the full request lifecycle would require a HomeAssistant
instance with:
- a real aiohttp web server
- a real config entry
- the engine wired up
- the integration's __init__.py fully loaded

That's the job of the integration test suite (see
``test_integration.py`` in this directory). This module focuses on
the unit-level correctness of the view classes themselves.

If you want to test the full request flow without spinning up HA,
you can do it manually:

    curl -H "Authorization: Bearer <long-lived-token>" \\
         http://localhost:8123/api/intentional/health
"""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from tests.dependencies import require_test_dependency

# conftest.py handles sys.path setup (adds both src/ and custom_components/).
# This is here for documentation only — if you run this test in isolation
# (without conftest), the imports below will fail.
REPO_ROOT = Path(__file__).parent.parent
INTEGRATION_DIR = REPO_ROOT / "custom_components" / "intentional"

# The api module imports homeassistant, which is a heavy dep. Skip
# the API unit tests if it's not available; the integration tests
# in test_integration.py cover the same code paths with a real HA.
require_test_dependency("homeassistant", reason="homeassistant not installed")
require_test_dependency("aiohttp", reason="aiohttp not installed")


# ── View class structure ───────────────────────────────────────────


@pytest.mark.asyncio
async def test_presentation_view_filters_validates_and_reports_missing_integration(monkeypatch):
    from custom_components.intentional import api
    from intentional.engine import Engine
    from intentional.yaml_loader import Rule

    engine = Engine(clock_fn=lambda: 0)
    engine.load_rules([Rule(id="room", when="true", target="light.room", set={"state": "on"})])
    engine.evaluate_all()
    hass = SimpleNamespace(states=SimpleNamespace(get=lambda _: None))
    monkeypatch.setattr(api, "_engine_for", lambda _: engine)
    monkeypatch.setattr(api, "_reconciliation_for", lambda _: None)
    monkeypatch.setattr(api, "_runtime_health", lambda _: {"status": "ok"})
    monkeypatch.setattr(api, "_entry_for_view", lambda _: None)
    monkeypatch.setattr(api, "area_for_target", lambda *_: SimpleNamespace(id="living", name="Living"))
    view = api.IntentionalPresentationView()
    assert view.requires_auth
    request = SimpleNamespace(app={"hass": hass}, query={"area": "living", "domain": "light"})
    response = await view.get(request)
    assert response.status == 200
    assert json.loads(response.body)["rules"][0]["scope"]["targets"] == ["light.room"]
    for query in ({"area": ""}, {"domains": "light"}):
        request.query = query
        assert (await view.get(request)).status == 400
    monkeypatch.setattr(api, "_engine_for", lambda _: None)
    assert (await view.get(request)).status == 503


def test_health_view_has_correct_url() -> None:
    from custom_components.intentional.api import IntentionalHealthView

    assert IntentionalHealthView.url == "/api/intentional/health"
    assert IntentionalHealthView.requires_auth is True
    assert IntentionalHealthView.name == "api:intentional:health"


async def test_health_view_includes_tick_runtime_liveness(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import custom_components.intentional.api as api
    from custom_components.intentional._engine import Engine
    from custom_components.intentional._engine.runtime import TickRuntime, runtime_key
    from custom_components.intentional.api import IntentionalHealthView
    from custom_components.intentional.const import CONF_RULE_DIR, DOMAIN

    engine = Engine(clock_fn=lambda: 1000)
    runtime = TickRuntime(tick_interval_ms=100)
    runtime.mark_success()
    entry = SimpleNamespace(entry_id="entry-1", data={CONF_RULE_DIR: "/tmp/rules"})
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=lambda domain: [entry]),
        data={DOMAIN: {"entry-1": engine, runtime_key("entry-1"): runtime}},
    )
    request = SimpleNamespace(app={"hass": hass})
    monkeypatch.setattr(api, "_persistence_health", lambda _hass: {"status": "ok"})
    monkeypatch.setattr(
        api,
        "_alerting_health",
        lambda _hass: {"status": "ok", "dirty": False, "current_error": None},
    )

    response = await IntentionalHealthView().get(request)
    body = json.loads(response.body.decode())

    assert response.status == 200
    assert body["status"] == "ok"
    assert body["runtime"]["status"] == "ok"
    assert body["runtime"]["last_success_age_ms"] is not None
    assert body["runtime"]["failure_count"] == 0
    assert body["alerting"]["status"] == "ok"


def test_rules_view_has_correct_url() -> None:
    from custom_components.intentional.api import IntentionalRulesView

    assert IntentionalRulesView.url == "/api/intentional/rules"
    assert IntentionalRulesView.requires_auth is True


def test_rule_view_supports_get_put_delete() -> None:
    """The /rules/{filename} endpoint should support GET, PUT, DELETE."""
    from custom_components.intentional.api import IntentionalRuleView

    assert hasattr(IntentionalRuleView, "get")
    assert hasattr(IntentionalRuleView, "put")
    assert hasattr(IntentionalRuleView, "delete")


def test_rule_history_views_have_correct_urls() -> None:
    from custom_components.intentional.api import (
        IntentionalRuleDocumentView,
        IntentionalRuleHistoryGenerationView,
        IntentionalRuleHistoryView,
        IntentionalRuleRollbackView,
    )

    assert IntentionalRuleDocumentView.url == "/api/intentional/rules/document"
    assert IntentionalRuleDocumentView.requires_auth is True
    assert IntentionalRuleHistoryView.url == "/api/intentional/rules/history"
    assert IntentionalRuleHistoryView.requires_auth is True
    assert "{generation" in IntentionalRuleHistoryGenerationView.url
    assert IntentionalRuleHistoryGenerationView.requires_auth is True
    assert IntentionalRuleRollbackView.url == "/api/intentional/rules/rollback"
    assert IntentionalRuleRollbackView.requires_auth is True


def test_reload_view_accepts_post() -> None:
    from custom_components.intentional.api import IntentionalReloadView

    assert IntentionalReloadView.url == "/api/intentional/reload"
    assert hasattr(IntentionalReloadView, "post")


def test_simulate_view_accepts_post() -> None:
    from custom_components.intentional.api import IntentionalSimulateView

    assert IntentionalSimulateView.url == "/api/intentional/simulate"
    assert IntentionalSimulateView.requires_auth is True
    assert hasattr(IntentionalSimulateView, "post")


def test_alerting_simulate_view_accepts_admin_post() -> None:
    from custom_components.intentional.api import (
        IntentionalAlertingPolicyHistoryGenerationView,
        IntentionalAlertingPolicyHistoryView,
        IntentionalAlertingPolicyRollbackView,
        IntentionalAlertingPolicyView,
        IntentionalAlertingSimulateView,
        IntentionalAlertingTestReceiverView,
    )

    assert IntentionalAlertingSimulateView.url == "/api/intentional/alerting/simulate"
    assert IntentionalAlertingSimulateView.requires_auth is True
    assert hasattr(IntentionalAlertingSimulateView, "post")
    assert IntentionalAlertingPolicyView.url == "/api/intentional/alerting/policy"
    assert hasattr(IntentionalAlertingPolicyView, "get")
    assert hasattr(IntentionalAlertingPolicyView, "put")
    assert IntentionalAlertingPolicyHistoryView.url.endswith("/policy/history")
    assert "{generation" in IntentionalAlertingPolicyHistoryGenerationView.url
    assert IntentionalAlertingPolicyRollbackView.url.endswith("/policy/rollback")
    assert hasattr(IntentionalAlertingPolicyRollbackView, "post")
    assert IntentionalAlertingTestReceiverView.url.endswith("/alerting/test-receiver")
    assert hasattr(IntentionalAlertingTestReceiverView, "post")


async def test_alert_api_and_sensor_share_durable_instance() -> None:
    from custom_components.intentional._engine.alerting import (
        AlertCoordinator,
        AlertObservation,
    )
    from custom_components.intentional.alerting import alerting_coordinator_key
    from custom_components.intentional.api import IntentionalAlertsView
    from custom_components.intentional.const import DOMAIN
    from custom_components.intentional.sensor import IntentionalAlertSensor

    class Store:
        async def async_load(self):
            return None

        async def async_save(self, _data):
            return None

    coordinator = AlertCoordinator(
        Store(), id_factory=lambda: "00000000-0000-4000-8000-000000000001"
    )
    await coordinator.async_load()
    await coordinator.async_observe(
        [
            AlertObservation(
                rule_id="freezer",
                name="FreezerTemperatureHigh",
                severity="critical",
                summary="Freezer is too warm",
                active=True,
            )
        ],
        now_ms=1_000,
    )
    entry = SimpleNamespace(entry_id="entry-1")
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=lambda _domain: [entry]),
        data={DOMAIN: {alerting_coordinator_key(entry.entry_id): coordinator}},
    )

    response = await IntentionalAlertsView().get(SimpleNamespace(app={"hass": hass}))
    alert = json.loads(response.body.decode())["alerts"][0]
    sensor = IntentionalAlertSensor(coordinator, entry, "freezer", "FreezerTemperatureHigh")

    assert response.status == 200
    assert sensor.native_value == alert["state"] == "firing"
    assert sensor.extra_state_attributes["instance_id"] == alert["instance_id"]


def test_high_leverage_views_have_correct_urls() -> None:
    from custom_components.intentional.api import (
        IntentionalCardView,
        IntentionalDashboardView,
        IntentionalPreviewView,
        IntentionalReplayView,
    )

    assert IntentionalPreviewView.url == "/api/intentional/preview"
    assert IntentionalPreviewView.requires_auth is True
    assert hasattr(IntentionalPreviewView, "post")
    assert IntentionalCardView.url == "/api/intentional/card"
    assert IntentionalCardView.requires_auth is True
    assert hasattr(IntentionalCardView, "get")
    assert IntentionalDashboardView.url == "/api/intentional/dashboard"
    assert IntentionalDashboardView.requires_auth is True
    assert hasattr(IntentionalDashboardView, "get")
    assert IntentionalReplayView.url == "/api/intentional/replay"
    assert IntentionalReplayView.requires_auth is True
    assert hasattr(IntentionalReplayView, "post")


async def test_migration_discovery_and_proposal_are_read_only() -> None:
    from custom_components.intentional.api import (
        IntentionalHAMigrationListView,
        IntentionalHAMigrationProposeView,
    )

    raw = {
        "id": "hall",
        "trigger": {"platform": "state", "entity_id": "binary_sensor.hall", "to": "on"},
        "action": {"service": "light.turn_on", "target": {"entity_id": "light.hall"}},
    }
    entity = SimpleNamespace(entity_id="automation.hall", raw_config=raw)
    hass = SimpleNamespace(
        data={"automation": SimpleNamespace(entities=[entity])},
        config_entries=SimpleNamespace(async_entries=lambda _domain: []),
    )

    class Request(dict):
        app = {"hass": hass}

        async def json(self):
            return {"entity_id": "automation.hall"}

    request = Request(hass_user=SimpleNamespace(is_admin=True))
    listed = json.loads((await IntentionalHAMigrationListView().get(request)).body)
    proposed = json.loads((await IntentionalHAMigrationProposeView().post(request)).body)

    assert listed["automations"][0]["entity_id"] == "automation.hall"
    assert "raw_config" not in listed["automations"][0]
    assert proposed["supported"] is True
    assert proposed["source_mutated"] is False
    assert raw["action"]["service"] == "light.turn_on"


def test_migration_summary_sanitizes_aliases() -> None:
    from custom_components.intentional.api import _automation_summary

    base = {"trigger": [], "action": []}
    assert _automation_summary("automation.x", {**base, "alias": "{{ states('sensor.secret') }}"})["alias"] == "[redacted]"
    assert _automation_summary("automation.x", {**base, "alias": "password=hidden"})["alias"] == "[redacted]"
    assert len(_automation_summary("automation.x", {**base, "alias": "a" * 500})["alias"]) == 120


def test_rollback_health_hides_diagnostics_from_non_admin(monkeypatch: pytest.MonkeyPatch) -> None:
    import custom_components.intentional.api as api
    from custom_components.intentional.const import DOMAIN

    entry = SimpleNamespace(entry_id="entry-1")
    safeguard = SimpleNamespace(health=lambda: {
        "state": "manual_intervention_required",
        "current_generation": "secret-generation",
        "last_error": "authorization token=secret",
    })
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=lambda _domain: [entry]),
        data={DOMAIN: {"entry-1:automatic_rollback": safeguard}},
    )
    monkeypatch.setattr(api, "AutomaticRollback", type(safeguard))

    assert api._rollback_health(hass) == {
        "state": "manual_intervention_required",
        "status": "degraded",
    }
    admin = api._rollback_health(hass, diagnostics=True)
    assert admin["current_generation"] == "secret-generation"
    assert admin["last_error"] == "[redacted]"


async def test_replay_resolves_semantic_metadata_like_simulation() -> None:
    from custom_components.intentional.api import IntentionalReplayView

    class Request(dict):
        app = {"hass": SimpleNamespace()}

        async def json(self):
            return {
                "contents": """
- id: motion
  while: {motion: {detected: {area: office}}}
  intent: {light.office: {state: on}}
  effect: {service: notify.phone, data: {message: motion}}
""",
                "timeline": [{"states": {"binary_sensor.motion.state": "on"}}],
                "semantic_metadata": [{
                    "entity_id": "binary_sensor.motion",
                    "area": "office",
                    "original_device_class": "motion",
                }],
            }

    response = await IntentionalReplayView().post(
        Request(hass_user=SimpleNamespace(is_admin=True))
    )
    body = json.loads(response.body.decode())

    assert response.status == 200
    assert body["steps"][0]["active_targets"] == ["light.office"]
    assert body["steps"][0]["effects"] == [{
        "rule_id": "motion",
        "domain": "notify",
        "service": "phone",
        "target": {},
        "data": {"message": "motion"},
    }]


def test_state_view_exposes_state() -> None:
    from custom_components.intentional.api import IntentionalStateView

    assert IntentionalStateView.url == "/api/intentional/state"
    assert hasattr(IntentionalStateView, "get")


async def test_receiver_test_is_admin_only_and_rate_limited(monkeypatch) -> None:
    from custom_components.intentional import api

    policy = SimpleNamespace(
        contents="""
route: {id: root, receiver: household}
receivers:
  - {name: household, destinations: [{type: persistent_notification}]}
"""
    )

    class Dispatcher:
        calls = []

        async def async_test_destination(self, destination, *, receiver):
            self.calls.append((destination, receiver))

    dispatcher = Dispatcher()
    hass = SimpleNamespace(config=SimpleNamespace(time_zone="UTC"))

    class Request(dict):
        app = {"hass": hass}

        async def json(self):
            return {"receiver": "household"}

    monkeypatch.setattr(api, "_alerting_policy_for", lambda _hass: policy)
    monkeypatch.setattr(api, "_alerting_dispatcher_for", lambda _hass: dispatcher)
    api._RECEIVER_TEST_LAST_MS.clear()
    request = Request(hass_user=SimpleNamespace(is_admin=True, id="admin-1"))

    response = await api.IntentionalAlertingTestReceiverView().post(request)
    limited = await api.IntentionalAlertingTestReceiverView().post(request)

    assert response.status == 200
    assert dispatcher.calls == [({"type": "persistent_notification"}, "household")]
    assert limited.status == 429


def test_explain_view_supports_target_param() -> None:
    from custom_components.intentional.api import IntentionalExplainView

    # URL pattern with a parameter
    assert "{target" in IntentionalExplainView.url
    assert hasattr(IntentionalExplainView, "get")


async def test_explain_view_reports_rule_firing_status() -> None:
    from custom_components.intentional._engine import Engine
    from custom_components.intentional._engine.yaml_loader import Rule
    from custom_components.intentional.api import IntentionalExplainView
    from custom_components.intentional.const import CONF_RULE_DIR, DOMAIN

    engine = Engine(clock_fn=lambda: 1000)
    engine.load_rules(
        [
            Rule(
                id="rule-on",
                when="input_boolean.test == 'on'",
                target="light.test",
                set={"state": "on"},
            )
        ]
    )
    engine.update_state("input_boolean.test", "on")
    engine.evaluate_all()

    entry = SimpleNamespace(entry_id="entry-1", data={CONF_RULE_DIR: "/tmp/rules"})
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=lambda domain: [entry]),
        data={DOMAIN: {"entry-1": engine}},
        states=SimpleNamespace(get=lambda _target: None),
    )
    request = SimpleNamespace(app={"hass": hass})

    response = await IntentionalExplainView().get(request, "light.test")
    body = json.loads(response.body.decode())

    assert response.status == 200
    assert body["target"] == "light.test"
    assert body["rules_for_target"] == [
        {
            "rule_id": "rule-on",
            "firing": True,
            "condition_firing": True,
            "blocked_by": [],
            "for_remaining_ms": None,
            "phase": "active",
            "active_for_ms": 0,
            "condition_active_for_ms": 0,
            "held_for_ms": None,
            "group": "",
            "profile": "",
        },
    ]


def test_all_views_require_auth() -> None:
    """All API views must require authentication."""
    from custom_components.intentional.api import (
        IntentionalDiagnosticsView,
        IntentionalExplainView,
        IntentionalHealthView,
        IntentionalReloadView,
        IntentionalRuleDocumentView,
        IntentionalRuleHistoryGenerationView,
        IntentionalRuleHistoryView,
        IntentionalRuleRollbackView,
        IntentionalRulesView,
        IntentionalRuleView,
        IntentionalStateView,
    )

    for view_cls in [
        IntentionalHealthView,
        IntentionalRulesView,
        IntentionalRuleDocumentView,
        IntentionalRuleHistoryView,
        IntentionalRuleHistoryGenerationView,
        IntentionalRuleRollbackView,
        IntentionalRuleView,
        IntentionalReloadView,
        IntentionalStateView,
        IntentionalExplainView,
        IntentionalDiagnosticsView,
    ]:
        assert view_cls.requires_auth is True, f"{view_cls.__name__} must require auth"


async def test_rule_document_response_has_no_file_semantics(hass) -> None:
    from custom_components.intentional.api import _rule_document_response

    store = SimpleNamespace(
        contents="- id: one\n  when: sensor.x == 'on'\n  emit:\n    target: light.x\n",
        generation="abc123",
        list_rules=lambda: [{"id": "one"}],
        authoring_rules=lambda: [{"id": "one", "definition": {"when": "sensor.x == 'on'"}}],
    )

    assert await _rule_document_response(hass, store) == {
        "contents": store.contents,
        "size": len(store.contents.encode("utf-8")),
        "generation": "abc123",
        "rule_count": 1,
        "authored_rules": store.authoring_rules(),
        "guided_fields": [],
        "source": "storage",
    }


async def test_alert_history_pages_do_not_download_or_shift_with_current_alerts(monkeypatch):
    from custom_components.intentional import api

    instances = [
        {"instance_id": f"instance-{i}", "rule_id": "one", "name": "Problem", "state": "resolved", "resolved_at_ms": i}
        for i in range(60, 0, -1)
    ]
    coordinator = SimpleNamespace(
        list_alerts=lambda: [{"rule_id": "one", "name": "Problem", "state": "inactive"}],
        list_instances=lambda: list(instances),
        health=lambda: {"status": "ok"},
    )
    monkeypatch.setattr(api, "_alerting_for", lambda _hass: coordinator)

    async def get(query):
        response = await api.IntentionalAlertsView().get(SimpleNamespace(app={"hass": None}, query=query))
        return response.status, json.loads(response.body)

    status, current = await get({"scope": "current"})
    assert status == 200
    assert len(current["alerts"]) == 1
    assert current["resolved_total"] == 60
    _, first = await get({"scope": "resolved", "limit": "25"})
    assert len(first["alerts"]) == 25
    assert first["alerts"][0]["instance_id"] == "instance-60"
    instances.insert(0, {**instances[0], "instance_id": "newest"})
    _, second = await get({"scope": "resolved", "limit": "25", "before": first["next_cursor"]})
    assert second["alerts"][0]["instance_id"] == "instance-35"
    assert not {a["instance_id"] for a in first["alerts"]} & {a["instance_id"] for a in second["alerts"]}
    assert (await get({"scope": "resolved", "before": "expired"}))[0] == 409
    for invalid in ("0", "101", "bad"):
        assert (await get({"scope": "resolved", "limit": invalid}))[0] == 400


def test_diagnostics_view_has_correct_url() -> None:
    from custom_components.intentional.api import IntentionalDiagnosticsView

    assert IntentionalDiagnosticsView.url == "/api/intentional/diagnostics"
    assert IntentionalDiagnosticsView.requires_auth is True


def test_validation_warns_for_presence_light_without_stability() -> None:
    from custom_components.intentional._engine.yaml_loader import load_rules_from_string
    from custom_components.intentional.api import _validation_warnings

    hass = SimpleNamespace(states=SimpleNamespace(get=lambda _target: None))
    rules = load_rules_from_string("""
- id: flaky-presence
  observe:
    binary_sensor.living_room_presence: on
  intent:
    light.sofa:
      state: on
""")

    warnings = _validation_warnings(hass, rules)

    assert warnings == [
        {
            "code": "presence_light_without_stability",
            "rule_id": "flaky-presence",
            "message": "Presence-driven light rule has no dwell (`after`/`for`) and no retention (`hold.until.for` or target `linger`); short sensor flaps can toggle lights.",
        }
    ]


def test_validation_accepts_hold_until_as_presence_stability() -> None:
    from custom_components.intentional._engine.yaml_loader import load_rules_from_string
    from custom_components.intentional.api import _validation_warnings

    hass = SimpleNamespace(states=SimpleNamespace(get=lambda _target: None))
    rules = load_rules_from_string("""
- id: stable-presence
  while:
    binary_sensor.living_room_presence: on
  hold:
    until:
      binary_sensor.living_room_presence: off
      for: 15m
  intent:
    light.sofa:
      state: on
""")

    assert _validation_warnings(hass, rules) == []


def test_validation_warns_for_unsupported_light_capabilities() -> None:
    from custom_components.intentional._engine.yaml_loader import load_rules_from_string
    from custom_components.intentional.api import _validation_warnings

    state = SimpleNamespace(attributes={"supported_color_modes": ["brightness"]})
    hass = SimpleNamespace(
        states=SimpleNamespace(get=lambda target: state if target == "light.sofa" else None)
    )
    rules = load_rules_from_string("""
- id: sofa-color
  observe:
    input_boolean.test: on
  intent:
    light.sofa:
      state: on
      color_temp_k: 2700
      rgb_color: [255, 120, 80]
""")

    warnings = _validation_warnings(hass, rules)

    assert {warning["code"] for warning in warnings} == {
        "unsupported_light_color_temp",
        "unsupported_light_color",
    }


# ── Error format consistency ───────────────────────────────────────


def test_error_returns_json_response() -> None:
    from aiohttp import web

    from custom_components.intentional.api import _error

    resp = _error("test message", "test_code", 400)
    assert isinstance(resp, web.Response)
    assert resp.status == 400
    # Body should be JSON
    assert resp.body is not None


def test_error_default_status_is_400() -> None:

    from custom_components.intentional.api import _error

    resp = _error("test", "test_code")
    assert resp.status == 400


def test_error_custom_status() -> None:

    from custom_components.intentional.api import _error

    for status in [400, 404, 500, 503]:
        resp = _error("test", "test_code", status)
        assert resp.status == status


# ── Register API ────────────────────────────────────────────────────


def test_register_api_is_callable() -> None:
    """register_api should be a callable that takes a hass instance."""
    from custom_components.intentional.api import register_api

    assert callable(register_api)


def test_register_api_registers_history_before_filename_route() -> None:
    from custom_components.intentional.api import register_api

    registered = []
    hass = SimpleNamespace(
        data={}, http=SimpleNamespace(register_view=lambda view: registered.append(view.url))
    )

    register_api(hass)

    assert registered.index("/api/intentional/rules/history") < registered.index(
        "/api/intentional/rules/{filename:.+}"
    )
    assert registered.index("/api/intentional/rules/document") < registered.index(
        "/api/intentional/rules/{filename:.+}"
    )


def test_register_api_is_idempotent() -> None:
    from custom_components.intentional.api import register_api

    registered = []
    hass = SimpleNamespace(
        data={},
        http=SimpleNamespace(register_view=lambda view: registered.append(view.url)),
    )

    register_api(hass)
    count = len(registered)
    register_api(hass)

    assert len(registered) == count


@pytest.mark.parametrize(
    ("view_name", "method_name", "args"),
    [
        ("IntentionalRuleDocumentView", "put", ()),
        ("IntentionalRuleDocumentView", "delete", ()),
        ("IntentionalRuleView", "put", ("rules.yaml",)),
        ("IntentionalRuleView", "delete", ("rules.yaml",)),
        ("IntentionalRuleByIDView", "patch", ("rule-1",)),
        ("IntentionalRuleRollbackView", "post", ()),
        ("IntentionalReloadView", "post", ()),
    ],
)
async def test_mutating_endpoints_require_admin(
    view_name: str,
    method_name: str,
    args: tuple[str, ...],
) -> None:
    from homeassistant.exceptions import Unauthorized

    from custom_components.intentional import api

    request = {"hass_user": SimpleNamespace(is_admin=False)}
    method = getattr(getattr(api, view_name)(), method_name)

    with pytest.raises(Unauthorized):
        await method(request, *args)


@pytest.mark.parametrize(
    ("view_name", "args"),
    [
        ("IntentionalRuleDocumentView", ()),
        ("IntentionalRuleView", ("rules.yaml",)),
        ("IntentionalRuleHistoryView", ()),
        ("IntentionalRuleHistoryGenerationView", ("generation",)),
        ("IntentionalDiagnosticsView", ()),
    ],
)
async def test_raw_inspection_endpoints_require_admin(
    view_name: str, args: tuple[str, ...]
) -> None:
    from homeassistant.exceptions import Unauthorized

    from custom_components.intentional import api

    request = {"hass_user": SimpleNamespace(is_admin=False)}
    with pytest.raises(Unauthorized):
        await getattr(api, view_name)().get(request, *args)


async def test_explain_and_state_responses_never_serialize_desired_secret() -> None:
    from custom_components.intentional._engine import Engine
    from custom_components.intentional._engine.yaml_loader import Rule
    from custom_components.intentional.api import IntentionalExplainView, IntentionalStateView
    from custom_components.intentional.const import CONF_RULE_DIR, DOMAIN

    secret = "api-secret-9815"
    engine = Engine(clock_fn=lambda: 0)
    engine.load_rules(
        [
            Rule(
                id="secure",
                when="true",
                target="lock.front",
                set={"state": "unlocked", "code": secret},
            )
        ]
    )
    engine.evaluate_all()
    entry = SimpleNamespace(entry_id="entry-1", data={CONF_RULE_DIR: "/tmp/rules"})
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=lambda domain: [entry]),
        data={DOMAIN: {"entry-1": engine}},
        states=SimpleNamespace(get=lambda _target: None),
    )
    request = SimpleNamespace(app={"hass": hass})

    responses = [
        await IntentionalExplainView().get(request, "lock.front"),
        await IntentionalStateView().get(request),
    ]

    assert all(secret not in response.body.decode() for response in responses)
    assert all("[redacted]" in response.body.decode() for response in responses)


async def test_json_object_endpoints_reject_non_object_json() -> None:
    from custom_components.intentional.api import _json_object

    request = SimpleNamespace(json=lambda: None)

    async def json_body() -> list[object]:
        return []

    request.json = json_body
    data, response = await _json_object(request)

    assert data is None
    assert response is not None
    assert response.status == 400
    assert json.loads(response.body.decode()) == {
        "error": "Request body must be a JSON object",
        "code": "bad_request",
    }


# ── URL pattern coverage ────────────────────────────────────────────


def test_url_patterns_are_unique() -> None:
    """No two views should register the same URL."""
    from custom_components.intentional.api import (
        IntentionalExplainView,
        IntentionalHealthView,
        IntentionalReloadView,
        IntentionalRuleDocumentView,
        IntentionalRuleHistoryGenerationView,
        IntentionalRuleHistoryView,
        IntentionalRuleRollbackView,
        IntentionalRulesView,
        IntentionalRuleView,
        IntentionalStateView,
    )

    urls = [
        IntentionalHealthView.url,
        IntentionalRulesView.url,
        IntentionalRuleDocumentView.url,
        IntentionalRuleHistoryView.url,
        IntentionalRuleHistoryGenerationView.url,
        IntentionalRuleRollbackView.url,
        IntentionalRuleView.url,
        IntentionalReloadView.url,
        IntentionalStateView.url,
        IntentionalExplainView.url,
    ]
    assert len(urls) == len(set(urls)), f"Duplicate URL patterns: {urls}"


def test_all_urls_under_api_intentional() -> None:
    """All API endpoints should be namespaced under /api/intentional/."""
    from custom_components.intentional.api import (
        IntentionalExplainView,
        IntentionalHealthView,
        IntentionalReloadView,
        IntentionalRuleDocumentView,
        IntentionalRuleHistoryGenerationView,
        IntentionalRuleHistoryView,
        IntentionalRuleRollbackView,
        IntentionalRulesView,
        IntentionalRuleView,
        IntentionalStateView,
    )

    for view_cls in [
        IntentionalHealthView,
        IntentionalRulesView,
        IntentionalRuleDocumentView,
        IntentionalRuleHistoryView,
        IntentionalRuleHistoryGenerationView,
        IntentionalRuleRollbackView,
        IntentionalRuleView,
        IntentionalReloadView,
        IntentionalStateView,
        IntentionalExplainView,
    ]:
        assert view_cls.url.startswith("/api/intentional/"), (
            f"{view_cls.__name__}.url = {view_cls.url!r} is not under /api/intentional/"
        )
