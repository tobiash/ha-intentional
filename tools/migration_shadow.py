"""Compare a saved migrate-ha proposal with a local replay_capture timeline."""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import re
from collections import Counter
from pathlib import Path

import yaml

from intentional.engine import Engine
from intentional.rule_model import RuleLoadError
from intentional.simulation import simulate_timeline
from intentional.yaml_loader import load_rules_from_string

if __package__:
    from .entity_ids import valid_entity_id
    from .replay_diff import (
        MAX_CAPTURE_BYTES,
        ReplayInputError,
        check_yaml,
        parse_request,
        read_text,
        reject_json_constant,
    )
else:
    from entity_ids import valid_entity_id
    from replay_diff import (
        MAX_CAPTURE_BYTES,
        ReplayInputError,
        check_yaml,
        parse_request,
        read_text,
        reject_json_constant,
    )

LIMITATIONS = [
    "Recorder evidence cannot identify the automation responsible for a change.",
    "Only sampled steps are evaluated. Recorder gaps and ordering within a millisecond are unknown.",
    "The proposal is evaluated alone as levels. Startup, withdrawal, and inactive target changes "
    "do not provide evidence about HA trigger edges.",
    "Source features omitted by the proposal cannot be recovered from its response.",
]


def entity_id(value):
    return valid_entity_id(value, ascii_only=True)


def finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def checked_rules(proposal):
    if not isinstance(proposal, dict):
        raise ReplayInputError("expected a proposal response object")
    source = proposal.get("source_entity_id")
    if not entity_id(source) or not source.startswith("automation."):
        raise ReplayInputError("invalid source automation ID")
    if proposal.get("source_mutated") is not False or proposal.get("supported") is not True:
        raise ReplayInputError("unsupported or invalid migration proposal")
    contents = proposal.get("yaml")
    if not isinstance(contents, str):
        raise ReplayInputError("proposal YAML is missing")
    check_yaml(contents, rules=True)
    root = yaml.compose(contents, Loader=yaml.SafeLoader)
    pending = [root]
    while pending:
        node = pending.pop()
        if isinstance(node, yaml.SequenceNode):
            pending.extend(node.value)
        if isinstance(node, yaml.MappingNode):
            keys = set()
            for key, value in node.value:
                if (
                    not isinstance(key, yaml.ScalarNode)
                    or key.tag != "tag:yaml.org,2002:str"
                    or key.value in keys
                ):
                    raise ReplayInputError("unsupported or duplicate YAML key")
                keys.add(key.value)
                pending.append(value)
    rules = yaml.safe_load(contents)
    if not isinstance(rules, list) or not 1 <= len(rules) <= 64:
        raise ReplayInputError("expected a bounded migration rule list")
    triggers, fields, unsupported = {}, set(), set()
    rule_ids = set()
    for rule in rules:
        if not isinstance(rule, dict) or set(rule) != {"id", "reason", "while", "intent"}:
            raise ReplayInputError("unsupported rule features (including delays and timers)")
        rule_id = rule["id"]
        if (
            not isinstance(rule_id, str)
            or not re.fullmatch(r"migrate-[a-z0-9-]{1,130}", rule_id)
            or rule_id in rule_ids
            or not isinstance(rule["reason"], str)
        ):
            raise ReplayInputError("invalid or duplicate migration rule ID")
        rule_ids.add(rule_id)
        condition = rule["while"]
        if not isinstance(condition, dict) or len(condition) != 1:
            raise ReplayInputError("expected one literal trigger condition per rule")
        entity, value = next(iter(condition.items()))
        numeric = isinstance(value, dict)
        if not entity_id(entity) or (
            not (
                numeric
                and value
                and set(value) <= {"gt", "lt"}
                and all(finite_number(item) for item in value.values())
            )
            and not (isinstance(value, str) and value and value not in {"unknown", "unavailable"})
        ):
            raise ReplayInputError("unsupported trigger condition")
        triggers[entity] = triggers.get(entity, False) or numeric
        intents = rule["intent"]
        if not isinstance(intents, dict) or not intents:
            raise ReplayInputError("expected explicit target intents")
        for target, intent in intents.items():
            if not entity_id(target) or target.split(".")[0] not in {"light", "switch"}:
                raise ReplayInputError("unsupported target")
            if not isinstance(intent, dict) or intent.get("state") not in ("on", "off"):
                raise ReplayInputError("unsupported target state")
            fields.add((target, "state"))
            for field, literal in intent.items():
                if field == "state":
                    continue
                if (
                    field == "brightness"
                    and target.startswith("light.")
                    and intent["state"] == "on"
                    and type(literal) is int
                    and 1 <= literal <= 255
                ):
                    fields.add((target, field))
                else:
                    unsupported.add((target, field))
    # Exclude an attribute globally if any rule uses its unsupported form.
    for rule in rules:
        for target, intent in rule["intent"].items():
            for field in list(intent):
                if (target, field) in unsupported:
                    del intent[field]
    return (
        load_rules_from_string(yaml.safe_dump(rules)),
        triggers,
        fields - unsupported,
        unsupported,
    )


def capture_timeline(request):
    if not isinstance(request, dict) or set(request) != {"timeline"}:
        raise ReplayInputError("expected a replay_capture timeline")
    timeline, _ = parse_request(request)
    for step in timeline:
        if set(step) != {"advance_ms", "time_of_day", "states", "actual"}:
            raise ReplayInputError("unsupported capture step features")
        for key in step["states"]:
            entity, _, field = key.rpartition(".")
            if not entity_id(entity) or field in {"changed", "triggered", "user_id", "context"}:
                raise ReplayInputError("unsupported observed field")
        for entity, snapshot in step["actual"].items():
            if (
                not entity_id(entity)
                or not isinstance(snapshot, dict)
                or set(snapshot) != {"state", "attributes"}
                or not isinstance(snapshot["state"], str)
                or not isinstance(snapshot["attributes"], dict)
            ):
                raise ReplayInputError("invalid recorded snapshot")
    if timeline[0]["advance_ms"] or not any(step["advance_ms"] for step in timeline):
        raise ReplayInputError("capture must begin at zero and span a positive window")
    return timeline


def available(snapshot):
    return snapshot is not None and snapshot["state"] not in {"unknown", "unavailable"}


def observation(snapshot, field):
    if not available(snapshot):
        return None
    if field == "state":
        return snapshot["state"] if snapshot["state"] in {"on", "off"} else None
    if snapshot["state"] == "on":
        value = snapshot["attributes"].get(field)
        if type(value) is int and 1 <= value <= 255:
            return value
    return None


def trigger_gaps(timeline, triggers):
    missing = set()
    for entity, numeric in triggers.items():
        state_key = f"{entity}.state"
        for index, step in enumerate(timeline):
            snapshot = step["actual"].get(entity)
            state = step["states"].get(state_key)
            if snapshot is None and index and state_key not in step["states"]:
                continue
            if not available(snapshot) or state != snapshot["state"]:
                missing.add(entity)
            elif numeric:
                try:
                    if not math.isfinite(float(state)):
                        missing.add(entity)
                except ValueError:
                    missing.add(entity)
    return missing


def compare(timeline, projections, fields, grace_ms):
    totals = Counter()
    intervals = []
    observed = {}
    episodes = {}
    elapsed = 0
    target_numbers = {
        target: index
        for index, target in enumerate(sorted({target for target, _ in fields}), start=1)
    }

    def record(episode, status, at):
        totals[status] += 1
        previous = episode["last"]
        if previous is not None and previous["status"] == status:
            previous["last_ms"] = at
            previous["samples"] += 1
        else:
            previous = {
                "target_number": episode["target_number"],
                "field": episode["field"],
                "status": status,
                "first_ms": at,
                "last_ms": at,
                "samples": 1,
            }
            episode["results"].append(previous)
            episode["last"] = previous

    def close(episode):
        if not episode["results"]:
            record(episode, "missing_observation", episode["start"])
        intervals.extend(episode["results"])

    for index, (step, projection) in enumerate(zip(timeline, projections, strict=True)):
        elapsed += step["advance_ms"]
        desired = {
            (row["target"], field): value
            for row in projection["resolved_targets"]
            for field, value in row["value"].items()
            if (row["target"], field) in fields
        }
        for key in sorted(episodes.keys() | desired.keys()):
            episode = episodes.get(key)
            wanted = desired.get(key)
            if episode is not None and episode["wanted"] != wanted:
                close(episodes.pop(key))
                episode = None
            if wanted is None:
                continue
            target, field = key
            if episode is None:
                baseline = observation(observed.get(target), field)
                episode = episodes[key] = {
                    "start": elapsed,
                    "target_number": target_numbers[target],
                    "field": field,
                    "wanted": wanted,
                    "baseline": baseline,
                    "startup": index == 0,
                    "last": None,
                    "results": [],
                }
            if target not in step["actual"]:
                continue
            value = observation(step["actual"][target], field)
            age = elapsed - episode["start"]
            if episode["startup"]:
                status = "missing_trigger_edge"
            elif value is None or episode["baseline"] is None:
                status = "missing_observation"
            elif value == wanted:
                if episode["baseline"] == wanted:
                    status = "preexisting"
                else:
                    status = "coalesced_match" if age == 0 else "match"
            elif age == 0 or age < grace_ms:
                status = "within_grace"
            else:
                status = "divergence"
            record(episode, status, elapsed)
        observed.update(step["actual"])
    for episode in episodes.values():
        close(episode)
    return dict(totals), sorted(intervals, key=lambda row: (row["first_ms"], row["status"]))


async def shadow(proposal, request, grace_ms=2000):
    if type(grace_ms) is not int or not 0 <= grace_ms <= 60_000:
        raise ReplayInputError("grace must be between 0 and 60000 ms")
    rules, triggers, fields, unsupported = checked_rules(proposal)
    timeline = capture_timeline(request)
    gaps = trigger_gaps(timeline, triggers)
    counts, intervals = {}, []
    if not gaps:
        engine = Engine(clock_fn=lambda: 0)
        engine.load_rules(rules)
        projections = await simulate_timeline(engine, timeline)
        counts, intervals = compare(timeline, projections, fields, grace_ms)
    return {
        "schema_version": 1,
        "grace_ms": grace_ms,
        "coverage": {
            "trigger_entities": len(triggers),
            "trigger_entities_with_gaps": len(gaps),
            "comparable_fields": len(fields),
            "unsupported_fields": len(unsupported),
            "fields_without_any_usable_observation": sum(
                not any(
                    observation(step["actual"].get(target), field) is not None for step in timeline
                )
                for target, field in fields
            ),
        },
        "sample_counts": counts,
        "comparison": "missing_trigger_coverage"
        if gaps
        else "sampled"
        if counts
        else "no_activation",
        "intervals": intervals,
        "limitations": LIMITATIONS,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("proposal", type=Path)
    parser.add_argument("capture", type=Path)
    parser.add_argument("--grace-ms", type=int, default=2000)
    args = parser.parse_args()
    try:
        proposal, capture = (
            json.loads(read_text(path, MAX_CAPTURE_BYTES), parse_constant=reject_json_constant)
            for path in (args.proposal, args.capture)
        )
        print(json.dumps(asyncio.run(shadow(proposal, capture, args.grace_ms)), sort_keys=True))
    except ReplayInputError as exc:
        parser.exit(2, f"migration_shadow: {exc}\n")
    except (
        ValueError,
        TypeError,
        KeyError,
        OSError,
        ArithmeticError,
        RecursionError,
        RuntimeError,
        RuleLoadError,
        yaml.YAMLError,
    ):
        parser.exit(2, "migration_shadow: invalid or unsupported local input\n")


if __name__ == "__main__":
    main()
