"""Bounded local history of target decisions and dispatch outcomes."""

from __future__ import annotations

import asyncio
import logging
import time
from collections import deque
from collections.abc import Awaitable, Callable, Mapping
from itertools import islice
from typing import TYPE_CHECKING

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store

if TYPE_CHECKING:
    from ._engine.compositor import ResolvedIntent
    from ._engine.reconciliation import ReconciliationEvent

_LOGGER = logging.getLogger(__name__)
CAPACITY = 1024
MAX_QUERY_LIMIT = 500
SAVE_DELAY_SECONDS = 30
STORAGE_TIMEOUT_SECONDS = 2
_STORE_WRITES_KEY = "intentional_decision_store_writes"
_EVENT_KINDS = frozenset({
    "service_applied", "service_failed", "service_denied_target_policy",
    "service_target_policy_recovered", "withdraw_cancelled_user_change",
    "withdraw_skipped_target_policy",
})
_POLICY_CODES = (
    "observe_only", "field_not_allowed", "automatic_state_forbidden",
    "user_authority_required", "target_unavailable", "max_retries_exhausted",
)
_TRANSITION_KINDS = frozenset({
    "cause_changed", "cause_released", "manual_override", "manual_cleared",
})


def decision_log_key(entry_id: str) -> str:
    return f"intentional_decision_log_{entry_id}"


class DecisionStore(Store):
    """Serialize physical writes and removal across instances of the same store."""

    def __init__(self, hass, entry_id: str) -> None:
        super().__init__(hass, 1, decision_log_key(entry_id), private=True, atomic_writes=True)
        self._pending_writes: dict[str, asyncio.Task[None]] = hass.data.setdefault(
            _STORE_WRITES_KEY, {}
        )

    async def _async_ordered_write(self, operation: Callable[[], Awaitable[None]]) -> None:
        previous = self._pending_writes.get(self.key)

        async def run() -> None:
            if previous is not None:
                await asyncio.wait((previous,))
            await operation()

        task = asyncio.create_task(run(), name=f"{self.key}_storage")
        self._pending_writes[self.key] = task

        def finished(done: asyncio.Task[None]) -> None:
            if self._pending_writes.get(self.key) is done:
                del self._pending_writes[self.key]
            if not done.cancelled():
                done.exception()

        task.add_done_callback(finished)
        # A caller deadline cannot stop an executor write. Keep this operation
        # in the queue until its worker returns, even if the caller leaves.
        await asyncio.shield(task)

    async def async_load(self):
        previous = self._pending_writes.get(self.key)
        if previous is not None:
            await asyncio.wait((previous,))
        return await super().async_load()

    async def _async_write_data(self, data: dict) -> None:
        write = super()._async_write_data
        await self._async_ordered_write(lambda: write(data))

    async def async_remove(self) -> None:
        await self._async_ordered_write(super().async_remove)


def _cause(rule_id: str) -> tuple[str, str | None]:
    return ("rule", rule_id[:128]) if rule_id else ("manual", None)


class DecisionLog:
    """An event-loop-owned ring, optionally mirrored to private HA storage."""

    def __init__(self, store=None) -> None:
        self._store = store
        self._records: deque[dict] = deque(maxlen=CAPACITY)
        self._causes: dict[str, tuple[str, str | None]] = {}
        self._save_pending = False
        self._dirty = False

    @property
    def persistent(self) -> bool:
        return self._store is not None

    async def async_load(self) -> None:
        if self._store is None:
            return
        try:
            async with asyncio.timeout(STORAGE_TIMEOUT_SECONDS):
                rows = await self._store.async_load()
        except (HomeAssistantError, OSError, KeyError, TypeError, NotImplementedError):
            self._store = None
            _LOGGER.warning("Could not load Intentional decision history; using memory only")
            return
        if rows is None:
            return
        if not isinstance(rows, list):
            self._store = None
            _LOGGER.warning("Invalid Intentional decision history format; using memory only")
            return
        for row in rows[-CAPACITY:]:
            if (
                isinstance(row, dict)
                and isinstance(row.get("kind"), str)
                and row["kind"] in _EVENT_KINDS | _TRANSITION_KINDS
                and isinstance(row.get("target"), str)
                and type(row.get("timestamp_ms")) is int
            ):
                self._records.append(self._row(
                    row["timestamp_ms"], row["target"], row["kind"],
                    row.get("source"), row.get("rule_id"),
                    withdraw=row.get("withdraw") is True, policy_code=row.get("policy_code"),
                ))

    @staticmethod
    def _row(timestamp_ms, target, kind, source, rule_id, *, withdraw=False, policy_code=None) -> dict:
        return {
            "timestamp_ms": timestamp_ms,
            "target": target[:255],
            "kind": kind,
            "source": source if source in ("rule", "manual") else None,
            "rule_id": rule_id[:128] if source == "rule" and isinstance(rule_id, str) else None,
            "withdraw": withdraw,
            "policy_code": policy_code if policy_code in _POLICY_CODES else None,
        }

    def _snapshot(self) -> list[dict]:
        self._save_pending = False
        return list(self._records)

    async def async_flush(self) -> None:
        if self._store is not None and self._dirty:
            try:
                async with asyncio.timeout(STORAGE_TIMEOUT_SECONDS):
                    await self._store.async_save(self._snapshot())
                self._dirty = False
            except (HomeAssistantError, OSError):
                # Prevent a pending delayed callback from initiating a write
                # after this entry has been unloaded.
                self._store.make_read_only()
                _LOGGER.warning("Could not save Intentional decision history")

    def record(self, target: str, kind: str, source=None, rule_id=None, *, withdraw=False, policy_code=None) -> None:
        self._records.append(self._row(
            time.time_ns() // 1_000_000, target, kind, source, rule_id,
            withdraw=withdraw, policy_code=policy_code,
        ))
        if self._store is not None:
            self._dirty = True
            if not self._save_pending:
                self._save_pending = True
                self._store.async_delay_save(self._snapshot, SAVE_DELAY_SECONDS)

    def capture(
        self, resolved_targets: Mapping[str, ResolvedIntent | None],
        events: list[ReconciliationEvent],
    ) -> None:
        """Publish cause transitions and allowlisted committed outcomes."""
        # A drift promotion skips dispatch for that target in this cycle.
        causes = {
            event.target: self._causes[event.target]
            for event in events
            if event.kind == "service_skipped_drift_promoted" and event.target in self._causes
        }
        for target, resolved in resolved_targets.items():
            winner = resolved.winning_intent if resolved else None
            if winner is None:
                continue
            cause = _cause(winner.rule_id)
            causes[target] = cause
            if self._causes.get(target) != cause:
                self.record(target, "cause_changed", *cause)
        for target in sorted(self._causes.keys() - causes.keys()):
            self.record(target, "cause_released", *self._causes[target])
        for event in events:
            if event.kind in _EVENT_KINDS and event.target:
                withdraw = event.withdrawal
                if withdraw:
                    rule_id = event.withdrawal_rule_id
                    cause = None if rule_id is None else _cause(rule_id)
                else:
                    cause = causes.get(event.target)
                self.record(
                    event.target, event.kind, *(cause or (None, None)),
                    withdraw=withdraw, policy_code=event.details.get("code"),
                )
        self._causes = causes

    def query(self, *, target=None, since_ms=None, until_ms=None, limit=100) -> list[dict]:
        matches = (
            row for row in reversed(self._records)
            if (target is None or row["target"] == target)
            and (since_ms is None or row["timestamp_ms"] >= since_ms)
            and (until_ms is None or row["timestamp_ms"] < until_ms)
        )
        return [dict(row) for row in islice(matches, limit)]
