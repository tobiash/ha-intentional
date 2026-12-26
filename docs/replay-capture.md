# Replay recorded entity history

Run from the repository root in an environment that can import the local
Intentional engine. These examples use synthetic data.

```sh
PYTHONPATH=src:. python -m tools.replay_capture \
  --history tools/replay_capture_examples/history.json \
  --entity binary_sensor.hall_motion \
  --start 2026-01-15T18:00:00Z --end 2026-01-15T18:05:00Z \
  --timezone Europe/Berlin > replay.json
```

Play the result with your local rules. The example projects an on command for
the hall light when motion starts. Service calls stay in the simulator.

```sh
PYTHONPATH=src:. python - <<'PY'
import asyncio
import json
from pathlib import Path

from intentional.engine import Engine
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string

rules = Path("tools/replay_capture_examples/rules.yaml")
engine = Engine(clock_fn=lambda: 1768500000000)
engine.load_rules(load_rules_from_string(rules.read_text()))
request = json.loads(Path("replay.json").read_text())
for step in asyncio.run(simulate_timeline(engine, request["timeline"])):
    print(step["calls"])
PY
```

Set the playback engine's starting clock to the requested start in Unix
milliseconds if the rules need the historical date. Pass simulator selector
memberships separately if your rules use selectors.

## Input and coverage

Supply a full Home Assistant history response as a JSON array of entity series.
Rows need an entity ID, state, and offset-aware timestamp. Use full history when
recording attribute changes. Repeat `--entity` for each entity and
`--attribute ENTITY:NAME` for each scalar attribute you intend to retain.
Only list entities and fields whose values you are comfortable storing locally.
Entity IDs and values can reveal household activity. Context, other attributes,
unselected entities, credentials, and server response bodies are never copied
into diagnostics or replay metadata.

To make a recorder request, replace `--history FILE` with `--fetch` and set
`HASS_URL` to the server origin and `HASS_TOKEN` to its bearer token through
your environment. Enter the origin without spaces or control characters.
Prefer HTTPS for bearer token transport. A successful fetch makes two Recorder
GETs for the selected entities, with no proxies or redirects. The first gets
changes through the inclusive end using an exclusive bound one microsecond
later. The second probes the start snapshot at start plus one microsecond,
with a one-microsecond window. Recorder uses a strict before-start baseline
and strict after-start changes, so the probe can recover a change exactly at
start. The first response supplies changes at start plus one microsecond and
later. Neither request starts before the selected period. When attributes are
selected, both requests disable significant-change filtering to include
recorded attribute-only changes.
Keep captured output local.

Select 1–100 entities and a window from 1 ms through 7 days. The local input file and each
GET response are capped at 8 MiB (up to 16 MiB of Recorder response bodies
per successful fetch). The simulator also limits the result to 500 steps, 200 observed fields
and 100 actual states per step, and 5,000 updates in total. Narrow the range or
allowlist if a limit is exceeded.

The latest sample at or before the start seeds each entity's actual snapshot.
Earlier available samples in the export can supply observed state and attributes
when that snapshot is unavailable. A recorder response seeded with only an
unavailable snapshot may lack those earlier values. Missing seeds fail
by default. With `--allow-missing`, the tool reports the number of missing
seeds on stderr and leaves those entities unset until their first sample.
Purges, recorder exclusions, and gaps after a seed cannot be inferred. The
simulator holds the last observation through gaps and evaluates only at emitted
steps. Recorder snapshots cannot recover intra-sample ordering or service
ownership.

## Playback format

Stdout is a simulator request object with a single `timeline` array. The
inclusive start and end are always represented. History updates are sorted by
UTC instant and grouped at identical timestamps. Cumulative `advance_ms`
equals elapsed time rounded down to whole milliseconds. Distinct sub-millisecond
events may therefore have a zero advance between them. `time_of_day` is the
local `HH:MM` at each instant in the selected timezone, including DST changes.

`states` contains observed `entity_id.state`, `entity_id.availability`, and
selected `entity_id.attribute` fields. Available samples set availability to
`available` and clear missing selected attributes with null. The live adapter
removes those keys. An `unknown` or `unavailable` sample updates availability
only, preserving any earlier observed state and attributes. `actual` carries
the recorded `{state, attributes}` snapshots for in-memory reconciliation,
including raw unavailable states. The simulator infers change pulses from
observed state updates, which can differ from live adapter pulses on recovery
or event attribute changes. Keep the requested start and timezone separately
if future playback needs to reconstruct dates or absolute timestamps.
