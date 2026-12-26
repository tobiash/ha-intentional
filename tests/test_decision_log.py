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


async def test_withdrawal_denial_and_retry_retain_last_applied_rule():
    from custom_components.intentional._engine.reconciliation import Reconciliation
    from tests.test_reconciliation import _FakeAdapter, _NoContextTracker

    now = 0
    engine = Engine(clock_fn=lambda: now)
    engine.load_rules([
        Rule(id="desk-on", when="input_boolean.desk == 'on'", target="light.desk", set={"state": "on"}),
    ])
    history = decision_log.DecisionLog()
    adapter = _FakeAdapter()
    tracker = _NoContextTracker()
    reconciler = Reconciliation(
        drift_override_ttl_ms=0, drift_confirmation_ms=0,
        service_failure_backoff_ms=100, retry_jitter_fn=lambda _target, _failures, delay: delay,
    )

    async def cycle(at):
        nonlocal now
        now = at
        engine.evaluate_all()
        resolved = {}
        events = await reconciler.tick(engine, adapter, tracker, now, resolved_targets=resolved)
        history.capture(resolved, events)

    engine.update_state("input_boolean.desk", "on")
    adapter.set_state("light.desk", "off")
    await cycle(0)
    engine.update_state("input_boolean.desk", "off")
    adapter.set_state("light.desk", "unavailable")
    await cycle(10)

    adapter.set_state("light.desk", "on")
    adapter._fail_next = True
    await cycle(20)
    await cycle(30)
    assert history.query(limit=1)[0]["kind"] == "service_failed"
    await cycle(121)

    rows = [row for row in history.query() if row["withdraw"]]
    assert [row["kind"] for row in rows] == [
        "service_applied", "service_failed",
        "service_target_policy_recovered", "service_denied_target_policy",
    ]
    assert {row["rule_id"] for row in rows} == {"desk-on"}
    assert rows[-1]["policy_code"] == "target_unavailable"
    assert adapter.calls[-1][:2] == ("light", "turn_off")


@pytest.mark.parametrize("replace_snapshot", [False, True])
async def test_opt_out_orders_removal_and_replacement_after_executor_write(
    tmp_path, monkeypatch, caplog, replace_snapshot,
):
    import asyncio
    from pathlib import Path
    from threading import Event

    from homeassistant.core import HomeAssistant

    from custom_components import intentional

    hass = HomeAssistant(str(tmp_path))
    writer = decision_log.DecisionStore(hass, "entry")
    await writer.async_save([{"kind": "old_snapshot"}])
    history = decision_log.DecisionLog(writer)
    history.record("light.desk", "manual_override", "manual")
    write_started = asyncio.Event()
    release_write = Event()
    loop = asyncio.get_running_loop()
    original_write = writer._write_prepared_data

    def blocked_write(mode, payload):
        loop.call_soon_threadsafe(write_started.set)
        if not release_write.wait(timeout=5):
            raise TimeoutError("test did not release executor write")
        original_write(mode, payload)

    monkeypatch.setattr(writer, "_write_prepared_data", blocked_write)
    monkeypatch.setattr(decision_log, "STORAGE_TIMEOUT_SECONDS", 0.1)
    monkeypatch.setattr(intentional, "STORAGE_TIMEOUT_SECONDS", 0.1)
    pending = []
    try:
        flush = asyncio.create_task(history.async_flush())
        pending.append(flush)
        async with asyncio.timeout(2):
            await write_started.wait()
            await flush

        # A fresh instance must not delete ahead of the blocked old writer.
        remover = decision_log.DecisionStore(hass, "entry")
        async with asyncio.timeout(2):
            await intentional._async_remove_decision_history(remover)
        assert "Could not remove Intentional decision history" in caplog.text

        replacement = decision_log.DecisionStore(hass, "entry")
        new_rows = [{"kind": "replacement_snapshot"}]
        if replace_snapshot:
            next_operation = asyncio.create_task(replacement.async_save(new_rows))
        else:
            next_operation = asyncio.create_task(replacement.async_load())
        pending.append(next_operation)
        await asyncio.sleep(0)
        assert not next_operation.done()

        release_write.set()
        async with asyncio.timeout(2):
            result = await next_operation
            if replace_snapshot:
                assert await replacement.async_load() == new_rows
            else:
                assert result is None
                assert not Path(replacement.path).exists()
    finally:
        release_write.set()
        await asyncio.gather(*pending, return_exceptions=True)
