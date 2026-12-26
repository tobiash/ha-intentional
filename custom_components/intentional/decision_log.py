"""Bounded local history of target decisions and dispatch outcomes."""

from __future__ import annotations

import logging
import time
from collections import deque
from collections.abc import Mapping
from itertools import islice
from typing import TYPE_CHECKING

from homeassistant.exceptions import HomeAssistantError

if TYPE_CHECKING:
    from ._engine.compositor import ResolvedIntent
    from ._engine.reconciliation import ReconciliationEvent

_LOGGER = logging.getLogger(__name__)
CAPACITY = 1024
MAX_QUERY_LIMIT = 500
SAVE_DELAY_SECONDS = 30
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
            rows = await self._store.async_load()
        except (HomeAssistantError, OSError, NotImplementedError):
            self._store = None
            _LOGGER.warning("Could not load Intentional decision history; using memory only")
            return
        if not isinstance(rows, list):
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
                await self._store.async_save(self._snapshot())
                self._dirty = False
            except (HomeAssistantError, OSError):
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
            cause = ("rule", winner.rule_id[:128]) if winner.rule_id else ("manual", None)
            causes[target] = cause
            if self._causes.get(target) != cause:
                self.record(target, "cause_changed", *cause)
        for target in sorted(self._causes.keys() - causes.keys()):
            self.record(target, "cause_released", *self._causes[target])
        for event in events:
            if event.kind in _EVENT_KINDS and event.target:
                withdraw = event.details.get("withdraw") is True or event.kind.startswith("withdraw_")
                cause = self._causes.get(event.target) if withdraw else causes.get(event.target)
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
