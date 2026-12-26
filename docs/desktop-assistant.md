# Offline lighting authoring

Run the CLI from a repository checkout with the project's Python environment active. Create a minimal `entities.json` with the exact entity IDs and optional names you want to use.

```json
{
  "light.office": ["office", "Büro"],
  "binary_sensor.motion": ["motion", "Bewegung"]
}
```

## Local commands

```sh
PYTHONPATH=src python tools/desktop_author.py --allowlist entities.json \
  --request 'turn office on when motion is on'
PYTHONPATH=src python tools/desktop_author.py --allowlist entities.json \
  --request 'Dimme Büro auf 35 %, wenn Bewegung an ist.' --output office-draft.yaml
```

The supported forms are `turn LIGHT on/off when SENSOR is on/off`, `set LIGHT to N% when SENSOR is on/off`, `schalte LICHT ein/aus, wenn SENSOR an/aus ist`, and `dimme LICHT auf N %, wenn SENSOR an/aus ist`. Brightness ranges from 1 to 100. Use an exact entity ID or a unique name from the allowlist. Name lookup ignores case and normalizes whitespace.

The preview shows the validated YAML and the desired state before, during, and after the sensor condition. An empty desired state means the rule has no active claim at that step. This isolated preview uses a synthetic sensor and one draft rule. Review the ID, target, brightness support, and interaction with your existing rules before using it. `--output` creates a new local file for review and refuses to overwrite an existing file.

## Optional desktop AI exchange

```sh
PYTHONPATH=src python tools/desktop_author.py --allowlist entities.json --export > exchange.json
```

Give the exported prompt and schema plus your request to a desktop AI manually. Export includes the allowlisted entity IDs. Use only identifiers and request details you intend to share. For example, save this proposal as `proposal.json`.

```json
{"light":"light.office","sensor":"binary_sensor.motion","condition":"on","state":"off"}
```

```sh
PYTHONPATH=src python tools/desktop_author.py --allowlist entities.json --import-proposal proposal.json
```

Both flows use the same allowlist and rule preview. A proposal with `"light":"lock.front_door"` or an extra `"effect"` field fails with exit code 2 before a draft is written. The CLI accepts only the documented JSON fields, with the on/off state and optional brightness. It runs locally without a model, network, telemetry, Home Assistant connection, or credential lookup.
