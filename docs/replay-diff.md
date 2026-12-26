# Compare rules against a recorded timeline

From the repository root, use a Python environment with the project's desktop
dependencies. The included example contains synthetic data.

```sh
PYTHONPATH=src:. python tools/replay_diff.py \
  tools/replay_diff_examples/capture.json \
  tools/replay_diff_examples/baseline.yaml \
  tools/replay_diff_examples/candidate.yaml \
  --start 2026-01-15T18:00:00Z
```

Replace the example paths with a local replay capture and two Intentional rule
files. The capture must be a JSON object with a nonempty `timeline`. Optional
top-level simulator settings are `reconciliation`, `selectors`,
`semantic_metadata`, and `alerting_policy` (YAML text). Each run starts with a
fresh engine and in-memory adapter. The command needs no Home Assistant
connection, AI service, or new dependency.

`--start` sets the simulated clock to an offset-aware ISO 8601 instant aligned to
milliseconds. Use the capture's original start to include UTC timestamps in the
report. Without it, the simulation starts at Unix time zero and the report shows
elapsed milliseconds. Both modes use the recorded `time_of_day` samples for
time-of-day conditions. Steps with the same elapsed time keep their input order.

## Read the result

Use `--format json` for timestamped differences per step. The example changes one
desired field while making the same number of reconciliation calls. The report
identifies changed fields, asymmetric desired-field removals, withdrawal events,
manual override differences, and service call count differences. Reconciliation
attempts and rejections, projected effects, and notification attempts and
rejections are counted separately. Intervals group consecutive changed samples
and give the first and last changed sample and the next unchanged sample, if
present. Behavior between samples is unknown. A successful comparison exits 0
even when differences are present. Invalid or unsupported input exits 2.

JSON includes field and target identifiers but omits values, observed
attributes, user IDs, service payloads, and internal activation IDs. Identifiers
can still reveal household details. Service counts can match even when commands
or recipients differ. Alert state and effect outcomes are outside the comparison.

## Coverage and limits

Coverage counts statically referenced fields present at the first step, first
supplied later, or absent throughout. It also reports fields with successive state samples that can be compared
and fields where unequal samples inferred an actual change pulse, rules with selector observations, and active targets lacking actual
snapshots. Selector dependencies and runtime-derived fields are outside static
coverage. Presence does not establish that a recorded value was available or
complete. Recorder gaps, capture exclusions, service ownership, and device
feedback under the candidate are unknown. Both rulesets see the same recorded
snapshots and the simulator holds the last snapshot until the next sample.
Generated values use the engine's rule, field, and clock seed.

The command caps capture size at 8 MiB and elapsed time at seven days.
The simulator caps timelines at 500 steps, observed updates at 200 per step,
actual snapshots at 100 per step, combined updates at 5,000, and projected
targets at 200. Rule files and each alerting policy are capped at 128 KiB,
8,000 YAML tokens, and 24 levels of nesting. Rules are limited to 100 declarations
and target entries before expansion and 100 expanded rules afterwards.
YAML tags, unquoted timestamps, anchors and aliases, duplicate rule mapping keys,
YAML merge keys, scene definitions and includes, Home Assistant scene
rules, and rule templates are rejected. Selector rules require resolvable
membership from the supplied selectors or semantic metadata. Treat policy and
rule files as local configuration from trusted sources.

## Replay with alert annotation templates

Add `--omit-alert-annotations` when either ruleset uses templates in
`alert.annotations`. The Python `replay` function accepts
`omit_alert_annotations=True`. This applies to alert mappings and alert lists
in either top-level rule lists or `rules:` mappings across YAML documents.
Replay checks the rule shapes and annotation size limits, then substitutes a
fixed summary and blanks the remaining annotation values before simulation.
This omits literal and templated text alike. Templates elsewhere still cause
replay to reject the input.

Text output reports the number of authored annotation values omitted on each
side. JSON includes these counts under `omitted_alert_annotations`. Alert
behavior and notification content cannot be compared in this mode. Matching
counts or an empty diff do not establish alert equivalence.
