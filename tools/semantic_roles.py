"""Compile explicit lighting roles from a local, minimal inventory export."""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path

import yaml

from intentional.engine import Engine
from intentional.rule_model import RuleLoadError
from intentional.simulation import MAX_PROJECTED_TARGETS, simulate_timeline
from intentional.yaml_loader import load_rules_from_string

if __package__:
    from .entity_ids import valid_entity_id
else:
    from entity_ids import valid_entity_id

MAX_BYTES = 1_000_000


class InputError(ValueError):
    """Invalid or unsafe compiler input."""


class CapabilityError(InputError):
    """A resolved member cannot fulfill the situation."""


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InputError("duplicate JSON key")
        result[key] = value
    return result


def read_json(path):
    with path.open("rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise InputError(f"input exceeds {MAX_BYTES} bytes")
    return json.loads(data.decode("utf-8"), object_pairs_hook=unique_object)


def fields(value, required, optional=()):
    if (
        not isinstance(value, dict)
        or set(required) - value.keys()
        or (value.keys() - set(required) - set(optional))
    ):
        raise InputError(f"expected fields {', '.join(required)} (optional: {', '.join(optional)})")


def token(value, pattern, label, *, domain=None):
    if domain is None:
        valid = isinstance(value, str) and re.fullmatch(pattern, value)
    else:
        valid = valid_entity_id(value, domains=(domain,), max_object_length=100, ascii_only=True)
    if not valid:
        raise InputError(f"invalid {label}")
    return value


def integer(value, low, high, label):
    if type(value) is not int or not low <= value <= high:
        raise InputError(f"{label} must be an integer from {low} to {high}")
    return value


def tokens(value, pattern, label, *, domain=None):
    if not isinstance(value, list):
        raise InputError(f"{label} must be a list")
    entries = [token(item, pattern, label, domain=domain) for item in value]
    if len(entries) != len(set(entries)):
        raise InputError(f"duplicate {label}")
    return set(entries)


SLUG = r"[a-z0-9_]{1,100}"
IDENTITY = r"[a-zA-Z0-9_.:-]{1,128}"


def parse_inventory(data):
    fields(data, ("version", "lights", "occupancy", "daylight_lux"))
    integer(data["version"], 1, 1, "inventory version")
    occupancy = tokens(data["occupancy"], None, "occupancy entity", domain="binary_sensor")
    daylight = tokens(data["daylight_lux"], None, "lux entity", domain="sensor")
    if not isinstance(data["lights"], list):
        raise InputError("lights must be a list")
    lights = {}
    identities = set()
    for light in data["lights"]:
        fields(light, ("entity_id", "area", "labels", "brightness"), ("identity", "kelvin"))
        entity = token(light["entity_id"], None, "light entity", domain="light")
        if entity in lights:
            raise InputError(f"duplicate light {entity}")
        if light["area"] is not None:
            token(light["area"], SLUG, "area")
        tokens(light["labels"], SLUG, "label")
        if type(light["brightness"]) is not bool:
            raise InputError(f"{entity} brightness capability must be boolean")
        if "kelvin" in light:
            bounds = light["kelvin"]
            if not isinstance(bounds, list) or len(bounds) != 2:
                raise InputError(f"{entity} needs minimum and maximum kelvin")
            low = integer(bounds[0], 1, 100000, "minimum kelvin")
            integer(bounds[1], low, 100000, "maximum kelvin")
        if "identity" in light:
            identity = token(light["identity"], IDENTITY, "stable identity")
            if identity in identities:
                raise InputError("ambiguous stable identity in inventory")
            identities.add(identity)
        lights[entity] = light
    return lights, occupancy, daylight


def resolve_roles(roles, lights, *, audit=False):
    if not isinstance(roles, dict) or not roles:
        raise InputError("roles must be a nonempty mapping")
    members = {}
    assigned = {}
    for name, role in sorted(roles.items()):
        token(name, SLUG, "role name")
        fields(role, ("area", "count"), ("labels", "exclude_entities", "exclude_identities"))
        area = token(role["area"], SLUG, "role area")
        labels = tokens(role.get("labels", []), SLUG, "role label")
        count = integer(role["count"], 1, MAX_PROJECTED_TARGETS, "role count")
        exclusions = tokens(
            role.get("exclude_entities", []), None, "excluded light", domain="light"
        )
        excluded_ids = tokens(role.get("exclude_identities", []), IDENTITY, "excluded identity")
        candidates = {
            entity: light
            for entity, light in sorted(lights.items())
            if light["area"] == area and labels <= set(light["labels"])
        }
        candidate_ids = {light.get("identity") for light in candidates.values()}
        if not audit and (exclusions - candidates.keys() or excluded_ids - candidate_ids):
            raise InputError(f"role {name} has exclusions that do not match its candidates")
        selected = {
            entity: light
            for entity, light in candidates.items()
            if entity not in exclusions and light.get("identity") not in excluded_ids
        }
        if not audit:
            if len(selected) != count:
                issue = "ambiguous" if len(selected) > count else "missing"
                raise InputError(
                    f"role {name} has {issue} members: expected {count}, found {len(selected)}"
                )
            for entity in selected:
                if entity in assigned:
                    raise InputError(f"{entity} is assigned to both {assigned[entity]} and {name}")
                assigned[entity] = name
        members[name] = selected
    return members


def membership_changes(before, after):
    old_identities = {
        light["identity"]: entity for entity, light in before.items() if "identity" in light
    }
    claimed = {
        old_identities[identity]
        for light in after.values()
        if (identity := light.get("identity")) in old_identities
    }
    remaining = set(before)
    changes = []
    for entity, light in after.items():
        identity = light.get("identity")
        old = old_identities.get(identity)
        if old is None and entity in remaining and entity not in claimed:
            old = entity
        if old is None:
            changes.append({"kind": "added", "entity": entity})
            continue
        remaining.discard(old)
        previous = before[old].get("identity")
        if old != entity:
            changes.append({"kind": "renamed", "before": old, "after": entity})
        elif previous != identity:
            kind = (
                "replaced" if previous is not None and identity is not None else "identity_changed"
            )
            changes.append({"kind": kind, "entity": entity})
        changed = [
            key for key in ("brightness", "kelvin") if before[old].get(key) != light.get(key)
        ]
        if changed:
            changes.append({"kind": "capabilities_changed", "entity": entity, "fields": changed})
    changes.extend({"kind": "removed", "entity": entity} for entity in sorted(remaining))
    return changes


def compile_situation(situation, members, occupancy, daylight):
    fields(
        situation,
        ("id", "role", "occupancy", "daylight_lux", "below_lux", "brightness_pct", "color_temp_k"),
    )
    rule_id = token(situation["id"], r"[a-z0-9_-]{1,100}", "rule ID")
    role = token(situation["role"], SLUG, "situation role")
    if role not in members:
        raise InputError(f"unknown role {role}")
    occupied = token(situation["occupancy"], None, "occupancy entity", domain="binary_sensor")
    lux = token(situation["daylight_lux"], None, "lux entity", domain="sensor")
    if occupied not in occupancy or lux not in daylight:
        raise InputError("situation sensors are missing from the inventory or have the wrong type")
    threshold = integer(situation["below_lux"], 1, 1_000_000, "lux threshold")
    brightness = integer(situation["brightness_pct"], 1, 100, "brightness percentage")
    kelvin = integer(situation["color_temp_k"], 1, 100000, "color temperature")
    targets = members[role]
    incompatible = []
    for entity, light in targets.items():
        bounds = light.get("kelvin")
        if not light["brightness"] or bounds is None or not bounds[0] <= kelvin <= bounds[1]:
            incompatible.append(entity)
    if incompatible:
        raise CapabilityError(
            f"{', '.join(incompatible)} cannot satisfy role {role} brightness and color temperature"
        )
    value = {"state": "on", "brightness_pct": brightness, "color_temp_k": kelvin}
    condition = f'{occupied}.state == "on" and {lux}.state < {threshold}'
    rules = [
        {
            "id": f"{rule_id}-{entity.removeprefix('light.')}",
            "when": condition,
            "emit": {"target": entity, "set": dict(value)},
            "authority": "automation",
            "reason": f"Occupied and below {threshold} lx",
        }
        for entity in targets
    ]
    text = yaml.safe_dump(rules, sort_keys=False)
    return text, dict.fromkeys(targets, value), occupied, lux, threshold


async def verify(text, expected, occupancy, daylight, threshold):
    rules = load_rules_from_string(text)
    engine = Engine(clock_fn=lambda: 1_000)
    engine.load_rules(rules, target_policies=rules.target_policies)
    samples = [
        ("off", threshold - 1, {}),
        ("on", threshold - 1, expected),
        ("on", threshold, {}),
        ("on", "unavailable", {}),
        ("on", threshold - 1, expected),
        ("off", threshold - 1, {}),
    ]
    steps = await simulate_timeline(
        engine,
        [
            {"states": {f"{occupancy}.state": state, f"{daylight}.state": str(lux)}}
            for state, lux, _ in samples
        ],
    )
    for record, (_, _, desired) in zip(steps, samples, strict=True):
        resolved = {item["target"]: item["value"] for item in record["resolved_targets"]}
        if resolved != desired:
            raise InputError(
                f"simulated desired state differs from the situation at step {record['index'] + 1}"
            )


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("preview", "compile"))
    parser.add_argument("inventory", type=Path)
    parser.add_argument("plan", type=Path)
    parser.add_argument("--previous", type=Path, help="previous inventory for preview change audit")
    args = parser.parse_args(argv)
    if args.previous is not None and args.command != "preview":
        parser.error("--previous requires preview")
    try:
        lights, occupancy, daylight = parse_inventory(read_json(args.inventory))
        plan = read_json(args.plan)
        fields(plan, ("roles", "situation"))
        members = resolve_roles(plan["roles"], lights)
        try:
            compiled = compile_situation(plan["situation"], members, occupancy, daylight)
        except CapabilityError as error:
            if args.command == "compile":
                raise
            blocker = str(error)
        else:
            asyncio.run(verify(*compiled))
            if args.command == "compile":
                print(compiled[0], end="")
                return 0
            blocker = None
        report = {"roles": {name: list(entries) for name, entries in members.items()}}
        if args.previous is not None:
            old_lights, _, _ = parse_inventory(read_json(args.previous))
            previous = resolve_roles(plan["roles"], old_lights, audit=True)
            report["changes"] = {
                name: membership_changes(previous[name], current)
                for name, current in members.items()
            }
        if blocker is not None:
            report["blocking_error"] = blocker
        print(json.dumps(report, indent=2))
        return int(blocker is not None)
    except (OSError, ValueError, RecursionError, RuleLoadError) as error:
        print(f"semantic roles: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
