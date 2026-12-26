# Target decision history

Intentional keeps the newest 1,024 entries per config entry in memory. A new
entry evicts the oldest entry at capacity. History lasts until the integration
unloads by default. To retain it across restarts, add this to
`configuration.yaml` and restart Home Assistant.

```yaml
intentional:
  persist_decision_log: true
```

With persistence enabled, Home Assistant saves a private local snapshot after
up to a 30-second batching window and flushes pending updates on normal
shutdown or unload. An unclean shutdown can lose unflushed records. Disabling
persistence and restarting, or removing the config entry, removes the stored
snapshot when storage I/O succeeds. An unreadable history falls back to
memory. Removal waits behind any in-flight write and can finish after the
configuration change returns. Failed removal reports a warning and can leave
the file on disk. In-memory history starts fresh when persistence is disabled. Entity
and rule identifiers can reveal household activity. Keep them free of secrets.

## Admin API

`GET /api/intentional/decision_log` returns `count`, `capacity`,
`persistent`, and `events` for the loaded entry. Events appear newest first
by insertion order. Optional parameters are an exact entity ID in `target`,
inclusive `since_ms`, exclusive `until_ms`, and `limit` (1–500, default
100). Time bounds are UTC Unix milliseconds. Invalid filters return 400.
An unloaded integration returns 503.

Each event contains `timestamp_ms`, `target`, `kind`, nullable `source`
(`rule` or `manual`), nullable `rule_id` (up to 128 characters), `withdraw`,
and nullable `policy_code` (an allowlisted policy reason). Cause transitions
track the primary winner from the committed reconciliation cycle. A release
entry carries the prior winner. Withdrawal outcomes use the winner retained
by reconciliation, including across retries.

| Kind | Meaning |
| --- | --- |
| `cause_changed`, `cause_released` | A primary winner appeared, changed, or stopped controlling a target. |
| `manual_override`, `manual_cleared` | Intentional captured a manual request or cleared an active override through `intentional.clear`. These can occur between ticks. |
| `service_applied`, `service_failed` | A reconciliation service call succeeded or failed. |
| `service_denied_target_policy` | A target policy blocked dispatch. |
| `service_target_policy_recovered` | A prior policy denial was cleared. The policy code describes the previous denial. This event can occur without a service call. |
| `withdraw_skipped_target_policy`, `withdraw_cancelled_user_change` | Target policy or a user change stopped a withdrawal. |

Service application means Home Assistant accepted the call. Superseded
reconciliation cycles, scene and effect calls, HA-level rejection of external
commands, and secondary field contributors are outside this history.
Rows omit requested or observed values, service payloads, exception messages,
free-text reasons, user IDs, and context IDs.
