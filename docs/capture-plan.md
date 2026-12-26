# Replay capture plan

```sh
PYTHONPATH=src:. python -m tools.capture_plan baseline.yaml candidate.yaml
```

Omit the candidate to plan for a single rule file. The command reads local
rules and prints JSON for review.

- For each key in `observations`, select that exact entity in your Recorder
  export. Each list names the extra attributes to retain. State and
  availability come from the history rows. Pass each ID as `--entity ID` and
  each listed attribute as `--attribute ID:NAME` to
  [offline replay_capture](replay-capture.md) with `--history`.
- `literal_actual_targets` lists optional IDs for reconciliation feedback.
  Add the ones you want as extra `--entity` flags, keeping any observation
  attributes for overlapping IDs. Review additional device attributes if you
  need attribute-level feedback. Capture treats each selected entity as both an
  observation and an actual snapshot.
- Choose the home's IANA timezone for `--timezone`. Capture supplies the
  clock at history updates and window boundaries. It does not insert steps at
  every clock threshold. A clock-only plan has no entity flags. Supply clock
  steps directly to replay_diff when no history is needed.
- `inferred_change_pulses` need consecutive recorded state values. Trigger
  pulses and other fields in `unsupported_fields` require separate evidence.
  Selector membership and its dynamic fields need explicit simulator input.
  Recorder history does not preserve generated samples, effect outcomes, or
  the runtime state that produced them.

Use a short window and check replay_diff's coverage. A plan identifies potential
inputs. Recorder availability, start snapshots, and timeline limits depend on
the actual history. Templates, scene definitions, and scene targets are outside
the replay loader's supported subset.

For rules with templated alert annotation text, explicitly pass
`--omit-alert-annotations` to both capture_plan and replay_diff. The plan
reports the number of substituted annotations across the supplied files.
Alert behavior and notification content are outside the comparison in this
mode. Templates elsewhere still cause a validation error.
