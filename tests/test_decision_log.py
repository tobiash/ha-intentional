"""Privacy, retention and HTTP contract for local target history."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from tests.dependencies import require_test_dependency

require_test_dependency("homeassistant", reason="homeassistant not installed")

from homeassistant.exceptions import Unauthorized  # noqa: E402

from custom_components.intentional import api, decision_log  # noqa: E402
from custom_components.intentional._engine import Engine  # noqa: E402
from custom_components.intentional._engine.reconciliation import ReconciliationEvent  # noqa: E402
from custom_components.intentional._engine.yaml_loader import Rule  # noqa: E402


def test_cause_transitions_and_service_outcomes_exclude_payloads():
    history = decision_log.DecisionLog()
    engine = Engine(clock_fn=lambda: 0)
    engine.load_rules([Rule(id="front", when="true", target="lock.front", set={"state": "unlocked", "code": "private-pin"})])
    engine.evaluate_all()
    resolved = {"lock.front": engine.resolve("lock.front")}
    history.capture(resolved, [])
    history.capture(resolved, [])
    history.capture(resolved, [
        ReconciliationEvent("service_failed", "lock.front", {"error": "private-error", "service_data": {"code": "private-pin"}}),
        ReconciliationEvent("context_ignored", "lock.front", {"state": "private-state"}),
    ])
    history.capture({}, [])
    rows = history.query()
    assert [row["kind"] for row in rows] == ["cause_released", "service_failed", "cause_changed"]
    assert {row["rule_id"] for row in rows} == {"front"}
    assert "private" not in json.dumps(rows)


async def test_retention_coalesced_storage_and_sanitized_restore(monkeypatch):
    monkeypatch.setattr(decision_log, "CAPACITY", 3)
    store = Mock(async_load=AsyncMock(), async_save=AsyncMock())
    history = decision_log.DecisionLog(store)
    for index in range(5):
        history.record(f"light.target_{index}", "manual_override", "manual")
    store.async_delay_save.assert_called_once()
    await history.async_flush()
    (saved,), _ = store.async_save.call_args
    assert [row["target"] for row in saved] == ["light.target_2", "light.target_3", "light.target_4"]
    store.async_load.return_value = [dict(row, payload="private") for row in saved]
    restored = decision_log.DecisionLog(store)
    await restored.async_load()
    assert restored.query() == history.query()
    assert "private" not in json.dumps(restored.query())


async def test_admin_query_target_time_limit_and_unloaded(monkeypatch):
    from aiohttp.test_utils import make_mocked_request

    history = decision_log.DecisionLog()
    times = iter((1, 2, 3, 4))
    monkeypatch.setattr(decision_log.time, "time_ns", lambda: next(times) * 1_000_000)
    for target in ("light.room", "light.other", "light.room", "light.room"):
        history.record(target, "manual_override", "manual")

    hass = SimpleNamespace(data={api.DOMAIN: {decision_log.decision_log_key("entry"): history}})
    monkeypatch.setattr(api, "_entry_for_view", lambda _: SimpleNamespace(entry_id="entry"))
    view = api.IntentionalDecisionLogView()
    assert view.requires_auth
    with pytest.raises(Unauthorized):
        await view.get({"hass_user": SimpleNamespace(is_admin=False)})

    def request(query=""):
        req = make_mocked_request("GET", f"{view.url}?{query}", app={"hass": hass})
        req["hass_user"] = SimpleNamespace(is_admin=True)
        return req

    response = await view.get(request("target=light.room&since_ms=1&until_ms=4&limit=1"))
    assert response.status == 200
    data = json.loads(response.body)
    assert data["count"] == 1
    assert not data["persistent"]
    assert data["events"][0]["timestamp_ms"] == 3
    for query in ("target=room", "limit=0", "limit=501", "until_ms=x", "since_ms=2&until_ms=1"):
        assert (await view.get(request(query))).status == 400
    hass.data.clear()
    assert (await view.get(request())).status == 503
