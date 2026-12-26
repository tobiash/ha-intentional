# Intentional panel live updates

The visible Rules and Alerts workspaces subscribe to `intentional/subscribe_panel`
on Home Assistant's WebSocket. The admin-only subscription sends empty
invalidation events when Intentional publishes changed rule or alert data or
when a currently published target changes state. The panel fetches the latest
snapshot through its existing REST endpoints. It coalesces bursts, queues a follow-up when an invalidation arrives during a
read, and leaves open drafts intact. Alert policy, a hidden tab or panel, and a detached panel
release the subscription.

Home Assistant restores the subscription after reconnect. The server sends an
initial invalidation on subscription, and the panel also refreshes on reconnect. If the subscription failed to start, the
panel retries when the connection is ready and at 15-second intervals while
connected and visible.
Visible panels check every 60 seconds during normal operation to catch changes
outside those signals, every 15 seconds if push is unavailable, and every five
seconds while relative rule, hold, or retry timers are present. Manual reload
and retry still work. If the account or admin permissions change on a mounted
panel, it hides the previous view and asks the user to reopen it. The original
identity can resume its in-memory draft if it returns before the panel closes.

In local Chromium with a controlled clock, after startup settled, a 25-second
idle window made zero world requests before and after the change. A second
25-second window with 250 unrelated Home Assistant updates went from four
world requests to zero. A burst of 20 Intentional invalidations produced one
world request. These are request counts from a synthetic fixture, with no live
Home Assistant traffic or performance measurements.
