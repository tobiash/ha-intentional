# Household lighting planner

Use the desktop terminal to review one explicitly supplied room occupancy and
activity instance. Start with the fictional
[example](../examples/household-lighting.json). From the repository root with
the project's Python environment active, run these commands.

```sh
PYTHONPATH=src:. python -m tools.household_lighting examples/household-lighting.json
PYTHONPATH=src:. python -m tools.household_lighting examples/household-lighting.json --draft
```

The first command prints zone decisions, hard bounds, and a simulated timeline.
The second prints ordinary Intentional YAML after the same validation. Both
read only the supplied file. The planner makes no network requests, creates no
files, and performs no Home Assistant edits. The draft omits profile aliases
and individual preferences. Supply pseudonyms and generic helper names. The
input file and terminal output are under your control.

- Set `now` to the planning time with a UTC offset. Supply a room and current
  activity, an occupancy session boolean that is on for this instance, and an
  activity selector whose selected value matches the activity. Supply distinct
  sleep and guest booleans and their expected active states.
- Include only explicitly opted-in profiles. For each, enter the preferred
  brightness and inclusive hard bounds for this activity, using integers from
  0 through 100. In a shared zone list all participating profiles. In a personal
  zone list the assigned profile. An empty participant list is allowed.
- Supply each light once and use lights with independent physical coverage.
  Each zone takes its own bounds and a separate range for active sleep and
  guest modes. Use `[0, 100]` to explicitly allow the full range. Zero means
  off. Guest limits come from the supplied policy, with no guest profile.
- An optional override supplies one zone, a dedicated HA timer, brightness,
  and an offset-aware expiry. Use the timer for this override alone. Its
  owner must set the duration to the remaining time until expiry and ensure
  it goes idle at expiry. The draft cannot enforce a wall-clock deadline or
  distinguish a restarted timer from the original one. Retire the draft or
  remove the override rule before reusing the timer or session helpers.

A compromise stays inside every applicable hard range, minimizes the largest
distance from any participant's preference, then minimizes total distance,
then favors lower brightness. Without preferences, a single hard-required
level can still be emitted. Incompatible ranges leave the zone unclaimed,
even during an override. A disallowed override leaves its zone unclaimed
while the timer is active. Planning at or after expiry omits the override
rule. For that zone, the baseline requires an idle timer. Paused, missing,
and unavailable timers leave it unclaimed.

The real loader and simulator check desired values and that claims withdraw
when the context ends or helper states become unavailable. A mode change
requires a separately reviewed draft. Before incorporating any draft, verify
helper truth and zone assignments and review existing rules that also affect
these lights. Hard bounds govern this planner's own claims. Other rules,
manual control, helper errors, and physical light spill can affect the room.
The draft uses ordinary automation authority and the receiving installation's
manual control policy. Withdrawal releases the claim to Intentional's normal
reconciliation.
