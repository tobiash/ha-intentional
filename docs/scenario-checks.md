# Check rules offline

Run from the repository root with the project's Python dependencies installed.
The checker reads local files and uses the pure Intentional simulator.

```sh
PYTHONPATH=src python tools/scenario_checks.py examples/scenario-checks/camera.yaml examples/scenario-checks/camera.json
PYTHONPATH=src python tools/scenario_checks.py examples/scenario-checks/camera-unsafe.yaml examples/scenario-checks/camera.json > violation.json
PYTHONPATH=src python tools/scenario_checks.py examples/scenario-checks/camera-unsafe.yaml examples/scenario-checks/camera.json --replay violation.json
```

The example requires the desired state of a synthetic camera switch to be
`"off"` when the home is occupied. It also checks that the target declares
shadow dispatch. The unsafe rules produce a violation after one action.
The JSON report includes elapsed time, the 1-based position of the failing
invariant, and the 1-based `action_numbers` that led to it. Replay with the same
check specification in its original order. The checker rebuilds the simulator
timeline from the initial state and those actions. Reports omit raw input
values, including sensor data and assertion values. Parser and engine errors
use a generic message when their details could quote input.

Try the expiration check with `expiration.yaml` and `expiration.json` in the
same directory. The request starts on and stays on, the initial evaluation
creates the desired state, and the modeled clock advances by 1, 4,999, or
5,000 ms per action. The checks require desired `"on"` before 5,000 ms and no
resolved desired state at or after 5,000 ms. Swap in
`expiration-restart.json` to see the simulator recreate the desired state
when a restart follows expiration with the request still on.

## Write a check

- `initial` maps fully qualified state keys such as `sensor.room.state` to
  known scalar values. Include every rule and invariant input.
- `actions` lists the choices available at each step, with repetition. An
  action can specify `advance_ms`, `restart: true`, and/or `states` for updates
  to initialized keys. The simulator advances time, restores a restart
  checkpoint if requested, applies updates, then evaluates rules.
- `depth` is the maximum action count after the initial evaluation. The
  checker visits the initial evaluation and all action sequences through
  that depth in breadth-first order. Ties follow the listed action order.
- Each `invariants` entry has a unique `id`, a known `target`, and an `expect`
  object. Use `{"field":"state","equals":"off"}` for exact typed equality,
  `{"desired":"absent"}` for absence of a resolved desired state, or
  `{"source":"policy","field":"dispatch","equals":"shadow"}` for an explicit
  policy field. Policy fields supported are `dispatch`, `ownership`, and
  `unavailable`. Optional `when` is a map of state equalities. Optional
  `from_ms` and `before_ms` limit the guard to an inclusive start and
  exclusive end relative to initialization.

| Exit | JSON status | Meaning |
| --- | --- | --- |
| 0 | checked within bounds | Every sequence was covered, every guard was reached, and all applicable checks held. |
| 1 | violation | A checkpoint contradicts an invariant. |
| 2 | invalid | A file, specification, or rule feature is invalid or unsupported. |
| 3 | inconclusive | The budget ran out, a guard never matched, a field could not be observed, or replay did not reproduce a violation. |

For `A` actions and depth `D`, the checker considers
`1 + A + … + A^D` timelines. It reruns each from a fresh engine with a fixed
initial clock, charging every simulated checkpoint against a 5,000-step
budget, including replayed prefixes. Input files are capped at 64,000 bytes each,
16 actions and invariants each, depth 8, 32 initial state keys, and 32
expanded rules and explicit target policies each. An action can advance at
most one day.

Results apply at evaluation checkpoints under the supplied sensor values and
action choices. Desired state and declared policy are simulator observations.
Physical camera behavior, live dispatch, and states between checkpoints are
outside this model. Supported rules use direct targets and known
`entity.state` inputs. Templates, YAML anchors, aliases, merges, explicit tags, and implicit timestamps, as well
as rule inheritance and scene includes,
selectors, edge observations,
wall-clock expressions, dynamic timers, effects, alerts, scenes, animations,
and value generators are unsupported. Unknown and unavailable sensor values
are rejected. An equality assertion with missing desired data is inconclusive,
even if it holds on every checkpoint where the field exists.
