# Try the desktop workflow offline

From the repository root, activate the project's Python environment. The
starter uses the standard library and runs the existing tools in that same
environment. The demo uses synthetic inputs and needs no Home Assistant
connection, credentials, or AI service.

```sh
python tools/desktop_workflow.py list
demo_dir="$(mktemp -d)/intentional-demo"
python tools/desktop_workflow.py demo "$demo_dir"
```

1. **Capture.** The recorder example becomes `timeline.json`, with motion on at
   one minute and off at three minutes.
2. **Author.** The starter uses `entities.json` and an explicit dimming request
   to write `candidate.yaml`. The baseline requests on without a brightness.
3. **Compare.** `comparison.json` shows the candidate adding a brightness claim
   when motion starts and withdrawing it when motion clears.
4. **Assert.** `scenario.json` checks 35% brightness when occupied and no
   desired state when vacant. `checks.json` reports coverage through two actions,
   including simulated restarts.

Run the comparison and checker again after reviewing your candidate:

```sh
PYTHONPATH=src:. python -m tools.replay_diff "$demo_dir/timeline.json" \
  "$demo_dir/baseline.yaml" "$demo_dir/candidate.yaml" --start 2026-01-15T18:00:00Z
PYTHONPATH=src:. python -m tools.scenario_checks \
  "$demo_dir/candidate.yaml" "$demo_dir/scenario.json"
```

For your own offline inputs, see [history capture](replay-capture.md),
[lighting authoring](desktop-assistant.md), and [scenario checks](scenario-checks.md).
Check results describe simulator checkpoints under the supplied observations
and action choices. If a demo step fails, earlier artifacts remain available
for inspection. Use a fresh directory to rerun it.

## Optional read-only entity export

With `HASS_URL` (an HTTPS origin) and `HASS_TOKEN` already set in your shell,
explicitly request up to 20 light, binary sensor, or sensor IDs. Use a new
destination in a private local directory. Enter the origin without spaces or
control characters.

```sh
python tools/desktop_workflow.py export-entities "$demo_dir/local-entities.json" \
  --entity light.hall --entity binary_sensor.hall_motion
PYTHONPATH=src:. python -m tools.desktop_author --allowlist "$demo_dir/local-entities.json" \
  --request 'set light.hall to 35% when binary_sensor.hall_motion is on'
```

Each exact ID must return HTTP 200 from its own state lookup. The exporter
uses the status only, follows no redirects and writes only the selected IDs
as keys with empty alias lists. Export and semantic roles accept ASCII object
IDs up to 100 characters. For desktop authoring, export only lights and binary
sensors with object IDs up to 80 characters. For [semantic roles](semantic-roles.md), copy
relevant IDs into your local inventory and fill in the area, labels, light
capabilities, and sensor roles you have verified. Keep entity IDs private
when they reveal household details.
