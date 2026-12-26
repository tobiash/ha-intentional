"""Guide the local Intentional tools through a synthetic lighting workflow."""

import argparse
import http.client
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

if __package__:
    from .entity_ids import valid_entity_id
else:
    from entity_ids import valid_entity_id

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "tools/replay_capture_examples"
START = "2026-01-15T18:00:00Z"
MOTION = "binary_sensor.hall_motion"
LIGHT = "light.hall"
TOOLS = {
    "capture_plan": "Plan a local Recorder capture from rules",
    "replay_capture": "Convert recorder history into a simulator timeline",
    "desktop_author": "Preview and write a lighting draft",
    "replay_diff": "Compare two rule sets on the same timeline",
    "scenario_checks": "Check invariants across bounded action sequences",
    "semantic_roles": "Preview and compile an inventory-based lighting plan",
    "household_lighting": "Compile a household lighting plan",
    "load_planning": "Plan energy loads from local inputs",
    "preference_learning": "Review light preferences from recorded evidence",
    "migration_shadow": "Compare supported Home Assistant automations in shadow replay",
}


class WorkflowError(ValueError):
    """An error safe to display without printing private inputs."""


def run_tool(name, *args):
    environment = os.environ.copy()
    for key in ("HASS_URL", "HASS_TOKEN", "HOMEASSISTANT_URL", "HOMEASSISTANT_TOKEN"):
        environment.pop(key, None)
    environment["PYTHONPATH"] = os.pathsep.join(
        [str(ROOT / "src"), str(ROOT), *filter(None, [environment.get("PYTHONPATH")])]
    )
    result = subprocess.run(
        [sys.executable, "-m", f"tools.{name}", *args],
        cwd=ROOT,
        env=environment,
        stdout=subprocess.PIPE,
        check=False,
    )
    if result.returncode:
        raise WorkflowError(f"{name} exited with status {result.returncode}.")
    return result.stdout


def write_json(path, data):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(data, stream, indent=2)
        stream.write("\n")


def demo(output):
    output = output.absolute()
    output.mkdir()
    allowlist = output / "entities.json"
    baseline = output / "baseline.yaml"
    candidate = output / "candidate.yaml"
    timeline = output / "timeline.json"
    scenario = output / "scenario.json"
    write_json(allowlist, {LIGHT: [], MOTION: []})
    baseline.write_bytes((EXAMPLES / "rules.yaml").read_bytes())

    print("1. Capture the synthetic motion history.", flush=True)
    timeline.write_bytes(
        run_tool(
            "replay_capture",
            "--history",
            EXAMPLES / "history.json",
            "--entity",
            MOTION,
            "--start",
            START,
            "--end",
            "2026-01-15T18:05:00Z",
            "--timezone",
            "UTC",
        )
    )
    print("2. Author a candidate that dims the hall light on motion.", flush=True)
    run_tool(
        "desktop_author",
        "--allowlist",
        allowlist,
        "--request",
        f"set {LIGHT} to 35% when {MOTION} is on",
        "--output",
        candidate,
    )

    print("3. Compare the candidate and baseline on the capture.", flush=True)
    comparison = run_tool(
        "replay_diff", timeline, baseline, candidate, "--start", START, "--format", "json"
    )
    (output / "comparison.json").write_bytes(comparison)
    if not json.loads(comparison)["differences"]:
        raise WorkflowError("The comparison did not show the expected change.")

    print("4. Check motion, vacancy and restart behavior.", flush=True)
    field = f"{MOTION}.state"
    write_json(
        scenario,
        {
            "initial": {field: "off"},
            "actions": [{"states": {field: state}} for state in ("on", "off")]
            + [{"restart": True}],
            "depth": 2,
            "invariants": [
                {
                    "id": "motion-on",
                    "when": {field: "on"},
                    "target": LIGHT,
                    "expect": {"field": "state", "equals": "on"},
                },
                {
                    "id": "motion-dim",
                    "when": {field: "on"},
                    "target": LIGHT,
                    "expect": {"field": "brightness_pct", "equals": 35},
                },
                {
                    "id": "vacant",
                    "when": {field: "off"},
                    "target": LIGHT,
                    "expect": {"desired": "absent"},
                },
            ],
        },
    )
    (output / "checks.json").write_bytes(run_tool("scenario_checks", candidate, scenario))
    print("Done. Review candidate.yaml, comparison.json and checks.json.")


def export_entities(output, entities, environment):
    """Verify explicitly listed entity IDs via individual read-only REST calls."""
    if (
        not 1 <= len(entities) <= 20
        or len(set(entities)) != len(entities)
        or any(
            not valid_entity_id(
                entity,
                domains=("light", "binary_sensor", "sensor"),
                max_object_length=100,
                ascii_only=True,
            )
            for entity in entities
        )
    ):
        raise WorkflowError("Select 1–20 unique light, binary_sensor or sensor entity IDs.")
    if os.path.lexists(output):
        raise WorkflowError("The export file already exists.")

    try:
        raw_origin = environment.get("HASS_URL", "")
        if any(char.isspace() or not char.isprintable() for char in raw_origin):
            raise ValueError
        origin = urlsplit(raw_origin)
        token = environment.get("HASS_TOKEN", "")
        if (
            origin.scheme != "https"
            or not origin.hostname
            or origin.username is not None
            or origin.path not in ("", "/")
            or origin.query
            or origin.fragment
            or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", token)
        ):
            raise ValueError
        host, port = origin.hostname, origin.port
    except ValueError:
        raise WorkflowError(
            "Set HASS_URL to an HTTPS origin and HASS_TOKEN to a bearer token."
        ) from None

    for entity in entities:
        connection = http.client.HTTPSConnection(host, port, timeout=5)
        try:
            connection.request(
                "GET", f"/api/states/{entity}", headers={"Authorization": f"Bearer {token}"}
            )
            with connection.getresponse() as response:
                status = response.status
        except (OSError, http.client.HTTPException, UnicodeError, ValueError):
            raise WorkflowError("The Home Assistant connection failed.") from None
        finally:
            connection.close()
        if status != 200:
            raise WorkflowError("An entity lookup failed. Check access and entity IDs.")
    write_json(output, {entity: [] for entity in sorted(entities)})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list", help="show the local tools")
    demo_parser = commands.add_parser("demo", help="run the offline demo")
    demo_parser.add_argument("output", type=Path, help="new directory for demo artifacts")
    export = commands.add_parser("export-entities", help="opt in to read-only HA entity lookups")
    export.add_argument("output", type=Path, help="new allowlist JSON file")
    export.add_argument("--entity", action="append", required=True, help="exact ID, repeatable")
    args = parser.parse_args()
    try:
        if args.command == "list":
            for tool, description in TOOLS.items():
                print(f"tools.{tool:<16} {description}")
        elif args.command == "demo":
            demo(args.output)
        else:
            export_entities(args.output, args.entity, os.environ)
    except WorkflowError as error:
        print(error, file=sys.stderr)
        return 2
    except OSError:
        print("Could not read the inputs or create new local output.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
