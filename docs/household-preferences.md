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
  and an offset-aware expiry. The review shows an eligible override's proposed
  brightness before expiry. The YAML contains only baseline rules because
  timer state alone cannot enforce a one-time deadline. For the override zone,
  the baseline requires an idle timer. Active, paused, missing, and unavailable
  timers leave the zone unclaimed, including if the timer is restarted.

A compromise stays inside every applicable hard range, minimizes the largest
distance from any participant's preference, then minimizes total distance,
then favors lower brightness. Without preferences, a single hard-required
level can still be emitted. Incompatible ranges leave the zone unclaimed,
even during an override. A requested override outside the hard ranges is
rejected. At or after expiry its preview reports that it has expired.

The real loader and simulator check desired values and that claims withdraw
when the context ends or helper states become unavailable. Sleep and guest
mode drafts can coexist for the same room and activity when they use the same
helpers and each covers a distinct pair of mode states. Replace the previous
draft for the same room, activity, and mode pair when changing its
participants, bounds, zones, or helpers. Remove superseded rules for zones
that have been removed or now abstain.

Before incorporating any draft, verify helper truth and zone assignments
and review existing rules that also affect these lights. Hard bounds govern this planner's own claims. Other rules,
manual control, helper errors, and physical light spill can affect the room.
The draft uses ordinary automation authority and the receiving installation's
manual control policy. Withdrawal releases the claim to Intentional's normal
reconciliation.
