"""Bounded offline invariant checking over Intentional simulation timelines."""

from __future__ import annotations

import argparse
import asyncio
import itertools
import json
import math
import re
from pathlib import Path

import yaml

from intentional.engine import Engine
from intentional.rule_model import RuleLoadError
from intentional.simulation import simulate_timeline
from intentional.when_parser import Comparison, EntityRef, LogicalOp, WhenSyntaxError, parse_when
from intentional.yaml_loader import load_rules_from_string

if __package__:
    from .entity_ids import valid_entity_id
else:
    from entity_ids import valid_entity_id

MAX_INPUT_BYTES = 64_000
MAX_REPLAYED_STEPS = 5_000
MAX_ADVANCE_MS = 86_400_000
CLOCK_START = 1_000
MISSING = object()


class CheckInputError(ValueError):
    """An input error whose message contains no supplied values."""


def read_text(path):
    with path.open("rb") as stream:
        data = stream.read(MAX_INPUT_BYTES + 1)
    if len(data) > MAX_INPUT_BYTES:
        raise CheckInputError(f"input exceeds {MAX_INPUT_BYTES} bytes")
    return data.decode("utf-8")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CheckInputError("duplicate JSON key")
        result[key] = value
    return result


def read_json(path):
    return json.loads(read_text(path), object_pairs_hook=unique_object)


def fields(value, required, optional=()):
    if (
        not isinstance(value, dict)
        or set(required) - value.keys()
        or (value.keys() - set(required) - set(optional))
    ):
        raise CheckInputError(
            f"expected fields {', '.join(required)} (optional: {', '.join(optional)})"
        )


def integer(value, low, high, label):
    if type(value) is not int or not low <= value <= high:
        raise CheckInputError(f"{label} must be an integer from {low} to {high}")


def known_scalar(value):
    if isinstance(value, str):
        return bool(value) and value.lower() not in {"unknown", "unavailable"}
    return type(value) in {int, bool} or (type(value) is float and math.isfinite(value))


def matches(actual, expected):
    return type(actual) is type(expected) and actual == expected


def valid_state_key(key):
    return (
        isinstance(key, str)
        and key.endswith(".state")
        and valid_entity_id(key.removesuffix(".state"), ascii_only=True)
    )


def state_map(value):
    if (
        not isinstance(value, dict)
        or len(value) > 32
        or any(not valid_state_key(key) or not known_scalar(item) for key, item in value.items())
    ):
        raise CheckInputError("states must map up to 32 entity.state keys to known scalar values")


def references(node):
    if isinstance(node, EntityRef):
        yield str(node)
    elif isinstance(node, Comparison | LogicalOp):
        yield from references(node.left)
        yield from references(node.right)


def validate_payload(value):
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise CheckInputError("rule payload keys must be strings")
            validate_payload(item)
    elif isinstance(value, list):
        for item in value:
            validate_payload(item)
    elif isinstance(value, str):
        if any(marker in value for marker in ("{{", "{%", "{#")):
            raise CheckInputError("rule templates are unsupported")
    elif value is not None and not known_scalar(value):
        raise CheckInputError("rule payloads must contain finite JSON values")


def preflight_yaml(text):
    for token in yaml.scan(text, Loader=yaml.SafeLoader):
        if isinstance(token, (yaml.tokens.AliasToken, yaml.tokens.AnchorToken)):
            raise CheckInputError("YAML anchors and aliases are unsupported")
        if isinstance(token, yaml.tokens.TagToken):
            raise CheckInputError("explicit YAML tags are unsupported")
    for document in yaml.compose_all(text, Loader=yaml.SafeLoader):
        pending = [document]
        while pending:
            node = pending.pop()
            if isinstance(node, yaml.MappingNode):
                for key, value in node.value:
                    if not isinstance(key, yaml.ScalarNode):
                        raise CheckInputError("non-scalar YAML keys are unsupported")
                    if key.value in {"scene", "scenes", "include", "extends", "<<"}:
                        raise CheckInputError(
                            "scenes, includes, inheritance, and YAML merges are unsupported"
                        )
                    pending.extend((key, value))
            elif isinstance(node, yaml.SequenceNode):
                pending.extend(node.value)
            elif isinstance(node, yaml.ScalarNode) and node.tag == "tag:yaml.org,2002:timestamp":
                raise CheckInputError(
                    "implicit YAML timestamps are unsupported; quote date strings"
                )


def load_model(path, initial):
    text = read_text(path)
    preflight_yaml(text)
    rules = load_rules_from_string(text, file=path)
    if len(rules) > 32 or len(rules.target_policies) > 32:
        raise CheckInputError("at most 32 expanded rules and 32 target policies are supported")
    for rule in rules:
        if any(
            (
                rule.intent_selectors,
                rule.observe_selectors,
                rule.observation_groups,
                rule.hold_observation_groups,
                rule.hold_until_observation_groups,
                rule.hysteresis,
                rule.for_entity,
                rule.dynamic_hold_after,
                rule.effects,
                rule.alerts,
                rule.scene,
                rule.animation,
                rule.generators,
                rule.edge_created,
            )
        ):
            raise CheckInputError("rule uses unsupported simulation inputs or behavior")
        for payload in (rule.set, rule.cap, rule.floor, rule.offset, rule.multiply, rule.withdraw):
            validate_payload(payload)
        for expression in (rule.when, rule.hold_when, rule.hold_until_when):
            if expression:
                for key in references(parse_when(expression)):
                    if not valid_state_key(key):
                        raise CheckInputError("rule uses an unsupported observation")
                    if key not in initial:
                        raise CheckInputError("rule needs initial state for an observation")
    return rules


def validate_check(check, initial, rules):
    fields(check, ("id", "target", "expect"), ("when", "from_ms", "before_ms"))
    if not isinstance(check["id"], str) or not check["id"].strip():
        raise CheckInputError("invariant id must be a non-empty string")
    target = check["target"]
    if not isinstance(target, str) or target not in (
        set(rules.target_policies) | {rule.target for rule in rules if rule.target}
    ):
        raise CheckInputError("invariant references an unknown target")
    when = check.get("when", {})
    state_map(when)
    if when.keys() - initial.keys():
        raise CheckInputError("invariant references an uninitialized guard state")
    start = check.get("from_ms", 0)
    end = check.get("before_ms", 8 * MAX_ADVANCE_MS + 1)
    integer(start, 0, 8 * MAX_ADVANCE_MS, "from_ms")
    integer(end, start + 1, 8 * MAX_ADVANCE_MS + 1, "before_ms")
    expect = check["expect"]
    if expect == {"desired": "absent"}:
        return
    fields(expect, ("field", "equals"), ("source",))
    source = expect.get("source", "desired")
    if source not in ("desired", "policy") or not known_scalar(expect["equals"]):
        raise CheckInputError("expect requires a known scalar and source desired or policy")
    if not isinstance(expect["field"], str) or not re.fullmatch(
        r"[a-z][a-z0-9_]*", expect["field"]
    ):
        raise CheckInputError("expect.field must be a field name")
    if source == "policy":
        if expect["field"] not in ("ownership", "dispatch", "unavailable"):
            raise CheckInputError("policy checks support ownership, dispatch, and unavailable")
        if target not in rules.target_policies:
            raise CheckInputError("policy check requires an explicit target policy")


def validate_spec(spec, rules_path):
    fields(spec, ("initial", "actions", "depth", "invariants"))
    initial = spec["initial"]
    state_map(initial)
    integer(spec["depth"], 0, 8, "depth")
    actions = spec["actions"]
    if not isinstance(actions, list) or not 1 <= len(actions) <= 16:
        raise CheckInputError("actions must contain 1 to 16 steps")
    for action in actions:
        fields(action, (), ("states", "advance_ms", "restart"))
        states = action.get("states", {})
        state_map(states)
        if states.keys() - initial.keys():
            raise CheckInputError("action states must be initialized")
        advance = action.get("advance_ms", 0)
        integer(advance, 0, MAX_ADVANCE_MS, "advance_ms")
        restart = action.get("restart", False)
        if type(restart) is not bool or not (states or advance or restart):
            raise CheckInputError("action must update states, advance time, or restart")
    rules = load_model(rules_path, initial)
    checks = spec["invariants"]
    if not isinstance(checks, list) or not 1 <= len(checks) <= 16:
        raise CheckInputError("invariants must contain 1 to 16 checks")
    for check in checks:
        validate_check(check, initial, rules)
    if len({check["id"] for check in checks}) != len(checks):
        raise CheckInputError("invariant ids must be unique")
    return rules


def evaluate(check, desired, policies):
    expect = check["expect"]
    target = check["target"]
    value = desired.get(target)
    if expect == {"desired": "absent"}:
        return value is None
    if expect.get("source") == "policy":
        value = policies[target]
    actual = (value or {}).get(expect["field"], MISSING)
    if not known_scalar(actual):
        return None
    return matches(actual, expect["equals"])


def action_sequences(spec):
    choices = range(1, len(spec["actions"]) + 1)
    for depth in range(spec["depth"] + 1):
        yield from itertools.product(choices, repeat=depth)


def replay_sequence(path, spec):
    report = read_json(path)
    sequence = report.get("action_numbers") if isinstance(report, dict) else None
    if (
        not isinstance(sequence, list)
        or len(sequence) > spec["depth"]
        or any(
            type(number) is not int or not 1 <= number <= len(spec["actions"])
            for number in sequence
        )
    ):
        raise CheckInputError("replay requires bounded action numbers from the check specification")
    return sequence


async def verify(spec, rules, replay=None):
    checks = spec["invariants"]
    policies = {target: policy.as_dict() for target, policy in rules.target_policies.items()}
    planned = sum(len(spec["actions"]) ** depth for depth in range(spec["depth"] + 1))
    report = {
        "status": "inconclusive",
        "bounds": {
            "depth": spec["depth"],
            "actions": len(spec["actions"]),
            "planned_timelines": planned,
            "simulation_step_budget": MAX_REPLAYED_STEPS,
        },
        "timelines_simulated": 0,
        "simulation_steps": 0,
    }
    observed = set()
    missing = set()
    for sequence in [replay] if replay is not None else action_sequences(spec):
        timeline = [
            {"states": spec["initial"]},
            *(spec["actions"][number - 1] for number in sequence),
        ]
        if report["simulation_steps"] + len(timeline) > MAX_REPLAYED_STEPS:
            report["reason"] = "simulation step budget exhausted"
            return report
        engine = Engine(clock_fn=lambda: CLOCK_START)
        engine.load_rules(rules, target_policies=rules.target_policies)
        steps = await simulate_timeline(engine, timeline)
        report["timelines_simulated"] += 1
        report["simulation_steps"] += len(steps)
        # Full search previously checked the shorter prefix. Replay checks every checkpoint.
        start = 0 if replay is not None else len(steps) - 1
        states = {}
        for index, (action, record) in enumerate(zip(timeline, steps, strict=True)):
            states.update(action.get("states", {}))
            if index < start:
                continue
            elapsed = record["now_ms"] - CLOCK_START
            desired = {item["target"]: item["value"] for item in record["resolved_targets"]}
            for check_number, check in enumerate(checks, 1):
                if not check.get("from_ms", 0) <= elapsed < check.get("before_ms", math.inf):
                    continue
                if any(
                    not matches(states[key], value) for key, value in check.get("when", {}).items()
                ):
                    continue
                observed.add(check_number)
                passed = evaluate(check, desired, policies)
                if passed is False:
                    report.update(
                        status="violation",
                        invariant_number=check_number,
                        elapsed_ms=elapsed,
                        action_count=index,
                        action_numbers=list(sequence[:index]),
                    )
                    return report
                if passed is None:
                    missing.add(check_number)
    report["unreached_invariants"] = sorted(set(range(1, len(checks) + 1)) - observed)
    report["missing_values"] = sorted(missing)
    if replay is not None:
        report["reason"] = "replay did not reproduce a violation"
    elif report["unreached_invariants"] or missing:
        report["reason"] = "unreached guards or missing assertion values"
    else:
        report["status"] = "checked within bounds"
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rules", type=Path, help="local Intentional YAML")
    parser.add_argument("checks", type=Path, help="JSON check specification")
    parser.add_argument("--replay", type=Path, help="replay a violation report")
    args = parser.parse_args(argv)
    stage = "check specification"
    try:
        spec = read_json(args.checks)
        stage = "rule document or check specification"
        rules = validate_spec(spec, args.rules)
        stage = "replay report"
        replay = replay_sequence(args.replay, spec) if args.replay else None
        stage = "simulation"
        report = asyncio.run(verify(spec, rules, replay))
    except CheckInputError as exc:
        report = {"status": "invalid", "reason": str(exc)}
    except (
        OSError,
        ValueError,
        TypeError,
        RecursionError,
        RuleLoadError,
        WhenSyntaxError,
        yaml.YAMLError,
        ArithmeticError,
        RuntimeError,
    ):
        report = {"status": "invalid", "reason": f"could not process {stage}"}
    print(json.dumps(report, indent=2, allow_nan=False))
    return {"checked within bounds": 0, "violation": 1, "invalid": 2, "inconclusive": 3}[
        report["status"]
    ]


if __name__ == "__main__":
    raise SystemExit(main())
