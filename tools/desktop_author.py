"""Author and simulate a single lighting rule entirely offline."""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
import unicodedata
from pathlib import Path

import yaml

from intentional.engine import Engine
from intentional.rule_model import RuleLoadError
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string

if __package__:
    from .entity_ids import valid_entity_id
else:
    from entity_ids import valid_entity_id

MAX_BYTES = 16_384
DOMAINS = {"light": "light", "sensor": "binary_sensor"}
STATES = ("on", "off")
# Home Assistant's entity ID slug rules for the two fixed domains.
GRAMMARS = (
    r"turn (?P<light>.+?) (?P<state>on|off) when (?P<sensor>.+?) is (?P<condition>on|off)",
    r"set (?P<light>.+?) to (?P<brightness>[0-9]{1,3})% when (?P<sensor>.+?) is (?P<condition>on|off)",
    r"schalte (?P<light>.+?) (?P<state>ein|aus),? wenn (?P<sensor>.+?) (?P<condition>an|aus) ist",
    r"dimme (?P<light>.+?) auf (?P<brightness>[0-9]{1,3})\s*%,? wenn (?P<sensor>.+?) (?P<condition>an|aus) ist",
)
TRANSLATION = {"ein": "on", "an": "on", "aus": "off"}


class InputError(ValueError):
    """A validation error safe to display without echoing supplied data."""


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InputError("duplicate JSON field")
        result[key] = value
    return result


def reject_constant(_value):
    raise InputError("nonfinite JSON value")


def read_json(path: Path):
    with path.open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise InputError("JSON file exceeds 16 KiB")
    try:
        return json.loads(
            raw.decode("utf-8"), object_pairs_hook=unique_object, parse_constant=reject_constant
        )
    except (ValueError, RecursionError) as exc:
        if isinstance(exc, InputError):
            raise
        raise InputError("expected valid UTF-8 JSON") from exc


def normalize(value: str) -> str:
    return " ".join(unicodedata.normalize("NFC", value).casefold().split())


def load_allowlist(path: Path):
    entries = read_json(path)
    if not isinstance(entries, dict) or not 1 <= len(entries) <= 64:
        raise InputError("allowlist must map 1–64 entity IDs to alias arrays")
    index: dict[str, dict[str, set[str]]] = {role: {} for role in DOMAINS}
    for entity, aliases in entries.items():
        if not valid_entity_id(entity, domains=DOMAINS.values(), max_object_length=80):
            raise InputError("allowlist only accepts light and binary_sensor entity IDs")
        if not isinstance(aliases, list) or len(aliases) > 8:
            raise InputError("each entity must have an array of up to eight aliases")
        domain = entity.partition(".")[0]
        role = "light" if domain == "light" else "sensor"
        for alias in aliases:
            if (
                not isinstance(alias, str)
                or not 1 <= len(alias) <= 80
                or not all(char.isalnum() or char in " _-" for char in alias)
                or not any(char.isalnum() for char in alias)
            ):
                raise InputError(
                    "aliases must use letters, numbers, spaces, underscores or hyphens"
                )
        for name in [entity, *aliases]:
            index[role].setdefault(normalize(name), set()).add(entity)
    return entries.keys(), index


def parse_request(request: str, index):
    if len(request) > 300 or not request.isprintable():
        raise InputError("request must be a single line of up to 300 characters")
    request = normalize(request).removesuffix(".")
    if request.count(" when ") > 1 or request.count(" wenn ") > 1:
        raise InputError("request must contain one unambiguous sensor condition")
    for grammar in GRAMMARS:
        match = re.fullmatch(grammar, request)
        if match:
            break
    else:
        raise InputError(
            "unsupported request; use turn/set or schalte/dimme with one sensor condition"
        )
    proposal = {}
    for role in DOMAINS:
        matches = index[role].get(match[role], set())
        if len(matches) != 1:
            raise InputError(f"{role} name is unknown or ambiguous")
        proposal[role] = next(iter(matches))
    for field in ("state", "condition"):
        value = match.groupdict().get(field) or "on"
        proposal[field] = TRANSLATION.get(value, value)
    if match.groupdict().get("brightness") is not None:
        proposal["brightness_pct"] = int(match["brightness"])
    return proposal


def proposal_schema(entities):
    properties = {
        role: {"enum": sorted(entity for entity in entities if entity.startswith(domain + "."))}
        for role, domain in DOMAINS.items()
    }
    if any(not field["enum"] for field in properties.values()):
        raise InputError("allowlist requires at least one light and one binary_sensor")
    properties.update(
        condition={"enum": list(STATES)},
        state={"enum": list(STATES)},
        brightness_pct={"type": "integer", "minimum": 1, "maximum": 100},
    )
    return {
        "type": "object",
        "properties": properties,
        "required": ["light", "sensor", "condition", "state"],
        "additionalProperties": False,
        "if": {"required": ["brightness_pct"]},
        "then": {"properties": {"state": {"const": "on"}}},
    }


def validate(proposal, schema):
    required = set(schema["required"])
    properties = schema["properties"]
    if (
        not isinstance(proposal, dict)
        or required - proposal.keys()
        or proposal.keys() - properties.keys()
    ):
        raise InputError("proposal has missing or extra fields")
    for field in schema["required"]:
        if proposal[field] not in properties[field]["enum"]:
            raise InputError(f"proposal has an invalid or out-of-scope {field}")
    if "brightness_pct" in proposal:
        value = proposal["brightness_pct"]
        limits = properties["brightness_pct"]
        if (
            type(value) is not int
            or not limits["minimum"] <= value <= limits["maximum"]
            or proposal["state"] != "on"
        ):
            raise InputError("brightness_pct requires state on and an integer from 1 to 100")


async def preview(proposal):
    sensor = proposal["sensor"]
    light = proposal["light"]
    condition = proposal["condition"]
    opposite = "off" if condition == "on" else "on"
    desired = {"state": proposal["state"]}
    if "brightness_pct" in proposal:
        desired["brightness_pct"] = proposal["brightness_pct"]
    # Hyphens separate fields unambiguously because object IDs cannot contain them.
    brightness = str(desired.get("brightness_pct", "default"))
    rule_id = "-".join(
        (
            "desktop-light",
            light.split(".", 1)[1],
            sensor.split(".", 1)[1],
            condition,
            desired["state"],
            brightness,
        )
    )
    draft = yaml.safe_dump(
        [
            {
                "id": rule_id,
                "while": {sensor: condition},
                "intent": {light: desired},
            }
        ],
        sort_keys=False,
    )
    rules = load_rules_from_string(draft)
    engine = Engine(clock_fn=lambda: 1_000)
    engine.load_rules(rules, target_policies=rules.target_policies)
    states = [opposite, condition, opposite]
    results = await simulate_timeline(
        engine, [{"states": {f"{sensor}.state": state}} for state in states]
    )
    simulation = [
        {
            "sensor_state": state,
            "desired": {item["target"]: item["value"] for item in record["resolved_targets"]},
        }
        for state, record in zip(states, results, strict=True)
    ]
    return {"draft_yaml": draft, "sensor": sensor, "simulation": simulation}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allowlist", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--request", help="English or German lighting request")
    mode.add_argument("--export", action="store_true", help="print desktop AI prompt and schema")
    mode.add_argument("--import-proposal", type=Path, help="preview a desktop AI JSON proposal")
    parser.add_argument("--output", type=Path, help="write draft YAML for review to a new file")
    args = parser.parse_args(argv)
    try:
        if args.export and args.output is not None:
            raise InputError("--output is only available for draft previews")
        entities, index = load_allowlist(args.allowlist)
        schema = proposal_schema(entities)
        if args.export:
            result = {
                "prompt": (
                    "Translate one lighting request into one JSON object matching the schema. "
                    "Use exact entity IDs from the schema. Ask the user about unclear names. "
                    "If unsupported, explain to the user and do not produce a proposal."
                ),
                "schema": schema,
            }
        else:
            proposal = (
                parse_request(args.request, index)
                if args.request is not None
                else read_json(args.import_proposal)
            )
            validate(proposal, schema)
            result = asyncio.run(preview(proposal))
            if args.output is not None:
                with args.output.open("x", encoding="utf-8") as stream:
                    stream.write(result["draft_yaml"])
        print(json.dumps(result, indent=2))
    except InputError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2
    except (OSError, RuleLoadError):
        print("Error: could not read input, validate draft, or create output", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
