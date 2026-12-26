"""Plan and verify a single, explicitly supplied household lighting context offline."""

from __future__ import annotations

import argparse
import asyncio
import json
import re
from datetime import datetime
from pathlib import Path

import yaml

from intentional.engine import Engine
from intentional.rule_model import RuleLoadError
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string

if __package__:
    from .entity_ids import valid_entity_id
    from .scenario_checks import CheckInputError, fields, integer, read_json
else:
    from entity_ids import valid_entity_id
    from scenario_checks import CheckInputError, fields, integer, read_json

NAME = r"[a-z][a-z0-9_]{0,47}"


def identifier(value, pattern, label):
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise CheckInputError(f"invalid {label}")


def percent(value):
    integer(value, 0, 100, "brightness")


def limits(value):
    if not isinstance(value, list) or len(value) != 2:
        raise CheckInputError("bounds must contain two brightness percentages")
    low, high = value
    percent(low)
    percent(high)
    if low > high:
        raise CheckInputError("bounds must be ascending")
    return low, high


def timestamp(value):
    if not isinstance(value, str):
        raise CheckInputError("expected an ISO 8601 timestamp with an offset")
    result = datetime.fromisoformat(value)
    if result.utcoffset() is None:
        raise CheckInputError("timestamp requires an offset")
    return result


def entries(value, maximum):
    if not isinstance(value, dict) or not 1 <= len(value) <= maximum:
        raise CheckInputError(f"expected a mapping with 1 to {maximum} entries")
    for name in value:
        identifier(name, NAME, "mapping identifier")
    return sorted(value.items())


def entity(value, domain, label):
    if not valid_entity_id(value, domains=(domain,)):
        raise CheckInputError(f"invalid {label}")


def helper(value, domain, state, gates):
    entity(value, domain, "helper entity")
    if value in gates:
        raise CheckInputError("helpers must be distinct")
    gates[value] = state


def context_gates(context):
    fields(context, ("room", "occupied", "activity", "activity_helper", "sleep", "guest"))
    identifier(context["room"], NAME, "room")
    identifier(context["activity"], NAME, "activity state")
    if context["activity"] in {"unknown", "unavailable"}:
        raise CheckInputError("activity must be known")
    gates = {}
    helper(context["occupied"], "input_boolean", "on", gates)
    helper(context["activity_helper"], "input_select", context["activity"], gates)
    for mode in ("sleep", "guest"):
        spec = context[mode]
        fields(spec, ("helper", "active"))
        if type(spec["active"]) is not bool:
            raise CheckInputError("sleep and guest active flags must be booleans")
        helper(spec["helper"], "input_boolean", "on" if spec["active"] else "off", gates)
    return gates


def profile_preferences(spec):
    result = {}
    if spec == {}:
        return result
    for alias, profile in entries(spec, 32):
        fields(profile, ("opt_in", "preferred", "bounds"))
        if profile["opt_in"] is not True:
            raise CheckInputError("each profile must explicitly opt in")
        percent(profile["preferred"])
        result[alias] = (profile["preferred"], limits(profile["bounds"]))
    return result


def override_spec(spec, now, zones):
    if spec is None:
        return None, False
    fields(spec, ("zone", "timer", "brightness", "expires"))
    identifier(spec["zone"], NAME, "override zone")
    if spec["zone"] not in zones:
        raise CheckInputError("override zone must be supplied")
    entity(spec["timer"], "timer", "override timer")
    percent(spec["brightness"])
    return spec, timestamp(spec["expires"]) > now


def zone_preferences(zone, preferences, context, used):
    fields(zone, ("lights", "participants", "bounds", "sleep", "guest"))
    lights = zone["lights"]
    if not isinstance(lights, list) or not 1 <= len(lights) <= 16:
        raise CheckInputError("each zone requires 1 to 16 lights")
    for light in lights:
        entity(light, "light", "light entity")
        if light in used:
            raise CheckInputError("each light must occur in only one zone")
        used.add(light)
    members = zone["participants"]
    if not isinstance(members, list):
        raise CheckInputError("participants must be a list of profile aliases")
    for alias in members:
        identifier(alias, NAME, "participant alias")
    if len(set(members)) != len(members) or any(alias not in preferences for alias in members):
        raise CheckInputError("participants must be distinct opted-in profiles")
    bounds = {"zone": limits(zone["bounds"])}
    for mode in ("sleep", "guest"):
        mode_limits = limits(zone[mode])
        if context[mode]["active"]:
            bounds[mode] = mode_limits
    targets = []
    for index, alias in enumerate(sorted(members), 1):
        preferred, member_limits = preferences[alias]
        bounds[f"participant {index}"] = member_limits
        targets.append(preferred)
    return sorted(lights), bounds, targets


def decision(bounds, preferences):
    low = max(pair[0] for pair in bounds.values())
    high = min(pair[1] for pair in bounds.values())
    if low > high:
        return None, "Hard brightness bounds do not intersect."
    if not preferences:
        if low == high:
            return low, "Hard bounds require this level."
        return None, "No opted-in preferences or uniquely required level."

    # Everyone gets one equal vote. Prefer the dimmer level on a full tie.
    def score(level):
        deviations = [abs(level - preferred) for preferred in preferences]
        return max(deviations), sum(deviations), level

    level = min(range(low, high + 1), key=score)
    worst, total, _ = score(level)
    return level, f"Equal-weight compromise with worst deviation {worst} and total {total}."


def draft_rule(prefix, zone, lights, level, gates):
    value = {"state": "on", "brightness_pct": level} if level else {"state": "off"}
    return {
        "id": f"{prefix}-{zone}-baseline",
        "while": {entity: {"is": state} for entity, state in gates.items()},
        "intent": dict.fromkeys(lights, value),
        "reason": "Reviewed household lighting context",
    }


async def plan(spec):
    fields(spec, ("now", "context", "profiles", "zones"), ("override",))
    now = timestamp(spec["now"])
    context = spec["context"]
    gates = context_gates(context)
    preferences = profile_preferences(spec["profiles"])
    zones = entries(spec["zones"], 8)
    override, fresh = override_spec(spec.get("override"), now, spec["zones"])
    rules, reports, used = [], {}, set()
    baseline, unchanged = {}, {}
    prefix = f"household-{context['room']}-{context['activity']}"
    for mode in ("sleep", "guest"):
        state = "on" if context[mode]["active"] else "off"
        prefix += f"-{mode}-{state}"
    for name, zone in zones:
        lights, bounds, targets = zone_preferences(zone, preferences, context, used)
        level, reason = decision(bounds, targets)
        reports[name] = {"baseline": level, "reason": reason, "hard_bounds": bounds}
        applies = override is not None and override["zone"] == name
        base_gates = {**gates, override["timer"]: "idle"} if applies else gates
        if level is not None:
            rule = draft_rule(prefix, name, lights, level, base_gates)
            rules.append(rule)
            baseline.update(rule["intent"])
            if not applies:
                unchanged.update(rule["intent"])
        if applies:
            requested = override["brightness"]
            if not fresh:
                reports[name]["override"] = "Expired. Baseline requires an idle timer."
            elif all(low <= requested <= high for low, high in bounds.values()):
                reports[name]["override"] = {
                    "preview_brightness": requested,
                    "expires": override["expires"],
                    "reason": "Preview only. Timer state cannot enforce a one-time expiry.",
                }
            else:
                reports[name]["override"] = "Override rejected due to hard bounds."
    draft = {"rules": rules}
    # Avoid YAML anchors even where lights share equal values.
    for rule in rules:
        rule["intent"] = {light: dict(value) for light, value in rule["intent"].items()}
    text = yaml.safe_dump(draft, sort_keys=False)
    preview = await verify(text, gates, context["occupied"], override, baseline, unchanged)
    return text, {"zones": reports, "simulation": preview}


async def verify(text, gates, occupied, override, baseline, unchanged):
    rules = load_rules_from_string(text)
    engine = Engine(clock_fn=lambda: 1_000)
    engine.load_rules(rules, target_policies=rules.target_policies)
    states = {f"{entity}.state": value for entity, value in gates.items()}
    stages = {"context absent": ({}, {})}
    if override is not None:
        timer = f"{override['timer']}.state"
        stages["timer active"] = ({**states, timer: "active"}, unchanged)
        stages["timer idle"] = ({timer: "idle"}, baseline)
        stages["timer active again"] = ({timer: "active"}, unchanged)
        stages["timer paused"] = ({timer: "paused"}, unchanged)
        stages["timer unavailable"] = ({timer: "unavailable"}, unchanged)
    else:
        stages["context active"] = (states, baseline)
    for entity in states:
        stages[f"{entity} unavailable"] = ({**states, entity: "unavailable"}, {})
    stages["context ended"] = ({**states, f"{occupied}.state": "off"}, {})
    steps = await simulate_timeline(engine, [{"states": update} for update, _ in stages.values()])
    preview = {}
    for (name, (_, expected)), step in zip(stages.items(), steps, strict=True):
        actual = {item["target"]: item["value"] for item in step["resolved_targets"]}
        if actual != expected:
            raise CheckInputError(f"draft simulation disagreed with the plan at {name}")
        preview[name] = actual
    return preview


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="context JSON file")
    parser.add_argument(
        "--draft", action="store_true", help="print verified YAML instead of review"
    )
    args = parser.parse_args()
    try:
        draft, review = asyncio.run(plan(read_json(args.input)))
    except CheckInputError as exc:
        parser.exit(2, f"Could not plan lighting. {exc}\n")
    except (ValueError, OSError, RecursionError, RuleLoadError):
        parser.exit(2, "Could not plan lighting. Check the input against the documented schema.\n")
    print(draft if args.draft else json.dumps(review, indent=2), end="" if args.draft else "\n")


if __name__ == "__main__":
    main()
