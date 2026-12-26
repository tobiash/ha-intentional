# Review lighting preferences offline

Run the learner on your desktop with Python 3.11+ and an installed IANA
timezone database. It reads local files and prints a review. It has no model,
network access, background job, or stored learning state.

## Prepare exports

For a recent window for one light, use the [desktop exporter](preference-export.md).
Use the manual steps below for local files, multiple lights or optional context.

- Save the admin [decision-log response](decision-log.md) for each selected
  light. Filter with `target=light.office`, `since_ms` and `until_ms` in UTC
  Unix milliseconds, and `limit=500`. Split a range if its response reaches the
  limit. Retention and restarts can leave gaps even below the limit. Keep all
  event kinds for the selected target so nearby rule activity can veto a match.
  For several responses, combine their `events` arrays into one flat array
  without changing timestamps. Exact repeats of an override timestamp for
  the same target count once.
- Use full Home Assistant Recorder history with attributes included. Keep
  light brightness updates, including attribute-only changes, and use
  `last_updated` timestamps. Minimal, attribute-free, compressed or sampled
  history may omit changes or lack the structure the converter requires.
  Include a starting snapshot and both sides of each event. Avoid exports
  with gaps or mismatched clocks. The learner cannot verify either.
- Select only the lights you want to review. An optional non-sensitive
  `input_boolean` context, such as a reading mode, must also be included in the
  capture. No identities or command payloads are needed.

Convert a local Recorder export, then analyze the resulting timeline. Use the
exact same offset-bearing start and the Home Assistant timezone in both
commands. The learner checks recorded clock values when present. Capture starts must be aligned to milliseconds. Each capture spans
up to seven days. Repeat `--capture START TIMELINE` for disjoint exports.

```sh
PYTHONPATH=src:. python -m tools.replay_capture \
  --history office-history.json --entity light.office \
  --attribute light.office:brightness --entity input_boolean.reading \
  --start 2026-01-15T20:55:00Z --end 2026-01-18T20:55:00Z \
  --timezone Europe/Berlin > office-timeline.json

python tools/preference_learning.py --events office-events.json \
  --capture 2026-01-15T20:55:00Z office-timeline.json \
  --target light.office --timezone Europe/Berlin \
  --context input_boolean.reading=on
```

## Interpret and simulate

The tool looks for a single on-to-on brightness decrease of at least 26
native levels, within three seconds on either side of an Intentional
`manual_override` record. It checks recorded values from 10 seconds before
through 15 seconds after the event. Missing values, noisy transitions, competing
decision-log activity, same-millisecond snapshots, or multiple overrides within 30 minutes can block the
affected bucket. A selected context must match throughout the window. Records
outside complete capture windows are excluded and counted.

Evidence is grouped into fixed three-hour local windows. A proposal needs
consistent endpoints within 12 native levels across at least three distinct
local dates. The cap rounds the highest endpoint up to a whole percent and
must still sit at least 10 percentage points below every eligible baseline.
This is a heuristic based on recorded sessions. Decision logs can label both
promoted drift and captured requests as manual overrides. Temporal proximity
establishes neither who adjusted the light nor what caused the change.

Append `--draft > office-draft.json` to print the proposed Rules document as
JSON (valid YAML). The review goes to stderr. An abstention leaves stdout
empty. Inspect the proposal before combining its `time_windows` and `rules`
with a local copy of your existing document. Use the local simulation in
[Replay capture](replay-capture.md) with the combined document. The draft
adds a sensor-authority modifier for `brightness_pct`. It supplies neither an
on/off state nor a brightness value by itself. A baseline expressed as native
`brightness` uses a different field. Ordinary manual brightness claims can
still be capped and explicit holds can take precedence, so simulate manual
control and both time boundaries before considering any use.
