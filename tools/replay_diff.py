"""Compare two local Intentional configurations against the same recorded inputs."""

from __future__ import annotations

import argparse
import asyncio
import json
import math
from collections import Counter
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import yaml

from intentional.engine import Engine
from intentional.rule_model import RuleLoadError
from intentional.simulation import simulate_timeline, validate_simulation_input
from intentional.when_parser import Comparison, EntityRef, LogicalOp, parse_when
from intentional.yaml_loader import load_rules_from_string

if __package__:
    from .offset_timestamps import parse_utc_timestamp
else:
    from offset_timestamps import parse_utc_timestamp

MAX_CAPTURE_BYTES = 8 * 1024 * 1024
MAX_YAML_BYTES = 128 * 1024
MAX_YAML_TOKENS = 8_000
MAX_RULES = 100
MAX_WINDOW_MS = 7 * 86_400_000
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
MISSING = object()
CLOCK_FIELD = "__time__.time_of_day"
TEMPLATE_MARKERS = ("{{", "{%", "{#")
ANNOTATION_LIMITATION = (
    "This mode substitutes placeholders for alert annotation text. "
    "Alert behavior and notification content cannot be compared in this mode."
)


class ReplayInputError(ValueError):
    """An input error whose message contains no supplied payload."""


def read_text(path: Path, limit: int) -> str:
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ReplayInputError(f"file exceeds {limit} bytes")
    return raw.decode("utf-8")


class ReplayRuleLoader(yaml.SafeLoader):
    """Reject ambiguous rule mappings before the schema loader sees them."""

    def construct_mapping(self, node: yaml.MappingNode, deep: bool = False) -> dict:
        keys = set()
        for key_node, _ in node.value:
            if key_node.tag == "tag:yaml.org,2002:merge":
                raise ReplayInputError("YAML merge keys are unsupported")
            if not isinstance(key_node, yaml.ScalarNode):
                raise ReplayInputError("YAML mapping keys must be scalars")
            key = self.construct_object(key_node)
            if key in keys:
                raise ReplayInputError("duplicate YAML mapping key")
            keys.add(key)
        return super().construct_mapping(node, deep=deep)


def is_annotation_value(path: tuple[str | int | None, ...]) -> bool:
    if path[:1] == ("rules",):
        path = path[1:]
    match path:
        case (int(), "alert", "annotations", str()):
            return True
        case (int(), "alert", int(), "annotations", str()):
            return True
    return False


def check_yaml(
    contents: str,
    *,
    rules: bool = False,
    omit_alert_annotations: bool = False,
    rule_loader: type[yaml.SafeLoader] = yaml.SafeLoader,
) -> int:
    if len(contents.encode("utf-8")) > MAX_YAML_BYTES:
        raise ReplayInputError("YAML exceeds 128 KiB")
    depth = 0
    for index, token in enumerate(yaml.scan(contents)):
        if index >= MAX_YAML_TOKENS:
            raise ReplayInputError("YAML exceeds 8000 tokens")
        if isinstance(token, yaml.TagToken):
            raise ReplayInputError("explicit YAML tags are unsupported")
        if isinstance(token, (yaml.AliasToken, yaml.AnchorToken)):
            raise ReplayInputError("YAML aliases and anchors are unsupported")
        if isinstance(
            token,
            (
                yaml.BlockMappingStartToken,
                yaml.BlockSequenceStartToken,
                yaml.FlowMappingStartToken,
                yaml.FlowSequenceStartToken,
            ),
        ):
            depth += 1
            if depth > 24:
                raise ReplayInputError("YAML nesting exceeds 24 levels")
        if isinstance(
            token, (yaml.BlockEndToken, yaml.FlowMappingEndToken, yaml.FlowSequenceEndToken)
        ):
            depth -= 1
        if (
            rules
            and not omit_alert_annotations
            and isinstance(token, yaml.ScalarToken)
            and any(marker in token.value for marker in TEMPLATE_MARKERS)
        ):
            raise ReplayInputError("rule templates are unsupported in deterministic replay")
    omitted = 0
    for document in yaml.compose_all(contents, Loader=yaml.SafeLoader):
        pending = [(document, ())]
        while pending:
            node, path = pending.pop()
            if isinstance(node, yaml.MappingNode):
                for key, value in node.value:
                    name = key.value if key.tag == "tag:yaml.org,2002:str" else None
                    pending.append((key, (None,)))
                    pending.append((value, (*path, name)))
            elif isinstance(node, yaml.SequenceNode):
                pending.extend((item, (*path, index)) for index, item in enumerate(node.value))
            elif isinstance(node, yaml.ScalarNode):
                if node.tag == "tag:yaml.org,2002:timestamp":
                    raise ReplayInputError("implicit YAML timestamps are unsupported; quote dates")
                if rules and omit_alert_annotations:
                    if node.tag == "tag:yaml.org,2002:str" and is_annotation_value(path):
                        omitted += 1
                    elif any(marker in node.value for marker in TEMPLATE_MARKERS):
                        raise ReplayInputError(
                            "rule templates are unsupported outside alert annotation text"
                        )
    if rules:
        declarations = 0
        for document in yaml.load_all(contents, Loader=rule_loader):
            if isinstance(document, dict) and document.get("scenes"):
                raise ReplayInputError("scene definitions and includes are unsupported")
            entries = document.get("rules", []) if isinstance(document, dict) else document
            if not isinstance(entries, list):
                continue  # The rule loader handles malformed documents.
            for entry in entries:
                intent = entry.get("intent") if isinstance(entry, dict) else None
                if isinstance(intent, dict) and "include" in intent:
                    raise ReplayInputError("scene definitions and includes are unsupported")
                declarations += max(1, len(intent)) if isinstance(intent, dict) else 1
                if declarations > MAX_RULES:
                    raise ReplayInputError("rule declarations and target entries exceed 100")
    return omitted


def load_engine(
    path: Path, start_ms: int, *, omit_alert_annotations: bool = False
) -> tuple[Engine, int]:
    contents = read_text(path, MAX_YAML_BYTES)
    omitted = check_yaml(
        contents,
        rules=True,
        omit_alert_annotations=omit_alert_annotations,
        rule_loader=ReplayRuleLoader,
    )
    rules = load_rules_from_string(contents)
    if len(rules) > MAX_RULES:
        raise ReplayInputError("rules exceed 100 expanded rules")
    if any(rule.scene for rule in rules):
        raise ReplayInputError("Home Assistant scene rules are unsupported")
    if omitted:
        # The schema loader validates original text and size limits without evaluating Jinja.
        # Remove text from the validated rules before they reach the engine.
        for index, rule in enumerate(rules):
            if rule.alerts:
                rules[index] = replace(
                    rule,
                    alerts=tuple(
                        replace(
                            alert,
                            summary="Omitted for replay",
                            annotations={
                                key: "Omitted for replay" if key == "summary" else ""
                                for key in alert.annotations
                            },
                        )
                        for alert in rule.alerts
                    ),
                )
    engine = Engine(clock_fn=lambda: start_ms, selector_resolver=lambda _: [])
    engine.load_rules(rules)
    return engine, omitted


def start_milliseconds(start: str | None) -> int:
    if start is None:
        return 0
    try:
        instant = parse_utc_timestamp(start, milliseconds=True)
    except ValueError as exc:
        raise ReplayInputError(str(exc)) from None
    return (instant - EPOCH) // timedelta(milliseconds=1)


def parse_request(request: Any) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    names = {
        "reconciliation": "reconciliation_options",
        "selectors": "selector_memberships",
        "semantic_metadata": "semantic_metadata",
        "alerting_policy": "alerting_policy",
    }
    if not isinstance(request, dict) or set(request) - (names.keys() | {"timeline"}):
        raise ReplayInputError("expected a timeline and supported simulator request fields")
    timeline = request.get("timeline")
    validate_simulation_input(
        timeline,
        request.get("reconciliation", {}),
        selector_memberships=request.get("selectors"),
        semantic_metadata=request.get("semantic_metadata"),
    )
    if not timeline:
        raise ReplayInputError("timeline must contain at least one step")
    if sum(step.get("advance_ms", 0) for step in timeline) > MAX_WINDOW_MS:
        raise ReplayInputError("timeline exceeds seven days")
    policies = [request.get("alerting_policy"), *(step.get("alerting_policy") for step in timeline)]
    for policy in policies:
        if policy is not None:
            if not isinstance(policy, str):
                raise ReplayInputError("alerting policy must be YAML text")
            check_yaml(policy)
    return timeline, {name: request[key] for key, name in names.items() if key in request}


def expression_fields(node: Any) -> set[str]:
    if isinstance(node, EntityRef):
        return {f"{node.entity_id}.{node.field}"}
    if isinstance(node, (Comparison, LogicalOp)):
        return expression_fields(node.left) | expression_fields(node.right)
    return set()


def static_dependencies(engine: Engine) -> tuple[set[str], int]:
    required = set()
    selector_rules = 0
    for rule in engine.loaded_rules():
        for expr in (rule.when, rule.hold_when, rule.hold_until_when):
            if expr:
                required.update(expression_fields(parse_when(expr)))
        if rule.for_entity:
            required.add(f"{rule.for_entity}.state")
        if rule.hysteresis:
            required.add(f"{rule.hysteresis.entity}.state")
        if rule.dynamic_hold_after and rule.dynamic_hold_after.adjustments:
            required.add(CLOCK_FIELD)
        if any(
            (
                rule.observe_selectors,
                rule.observation_groups,
                rule.hold_observation_groups,
                rule.hold_until_observation_groups,
            )
        ):
            selector_rules += 1

    return required, selector_rules


def coverage(engine: Engine, timeline: list[dict[str, Any]], targets: set[str]) -> dict[str, Any]:
    required, selector_rules = static_dependencies(engine)
    initial = set(timeline[0].get("states", {})) - {CLOCK_FIELD}
    observed = {key for step in timeline for key in step.get("states", {})} - {CLOCK_FIELD}
    actual = {key for step in timeline for key in step.get("actual", {})}
    if timeline[0].get("time_of_day") is not None:
        initial.add(CLOCK_FIELD)
    if any(step.get("time_of_day") is not None for step in timeline):
        observed.add(CLOCK_FIELD)
    pulse_sources = {
        key.removesuffix(".changed") + ".state": key for key in required if key.endswith(".changed")
    }
    previous_states = {}
    comparable_pulses = set()
    inferred_pulses = set()
    for step in timeline:
        for key, value in step.get("states", {}).items():
            if key not in pulse_sources:
                continue
            if key in previous_states:
                pulse = pulse_sources[key]
                comparable_pulses.add(pulse)
                if previous_states[key] != value:
                    inferred_pulses.add(pulse)
            previous_states[key] = value
    return {
        "static_fields_required": len(required),
        "static_fields_recorded_at_first_step": len(required & initial),
        "static_fields_recorded_later_only": len(required & (observed - initial)),
        "static_fields_never_recorded": sorted(required - observed - comparable_pulses),
        "comparable_change_pulse_fields": sorted(comparable_pulses),
        "inferred_change_pulse_fields": sorted(inferred_pulses),
        "rules_with_selector_observations": selector_rules,
        "projected_targets": len(targets),
        "projected_targets_without_initial_actual": sorted(
            targets - timeline[0].get("actual", {}).keys()
        ),
        "projected_targets_without_any_actual": sorted(targets - actual),
    }


def value_key(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: value_key(item) for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        return [value_key(item) for item in value]
    # Preserve type distinctions without retaining values in the report.
    if isinstance(value, float) and math.isnan(value):
        return float, "nan"
    return type(value), value


def desired(step: dict[str, Any]) -> dict[tuple[str, str], Any]:
    return {
        (item["target"], field): value_key(value)
        for item in step["resolved_targets"]
        for field, value in item["value"].items()
    }


def overrides(step: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {
        item["target"]: {key: override[key] for key in ("fields", "expires_at_ms", "resume")}
        for item in step["targets"]
        if (override := item["manual_override"]) is not None
    }


def withdrawal_events(step: dict[str, Any]) -> dict[tuple[str, str], list[Any]]:
    withdrawals: dict[tuple[str, str], list[Any]] = {}
    for event in step["events"]:
        details = event["details"]
        if event["kind"].startswith("withdraw_") or details.get("withdraw") is True:
            key = event["target"], event["kind"]
            plan = (
                details.get("domain"),
                details.get("service"),
                value_key(details.get("service_data")),
            )
            withdrawals.setdefault(key, []).append(plan)
    return withdrawals


def compare_withdrawals(left: dict[str, Any], right: dict[str, Any]) -> list[dict[str, Any]]:
    baseline, candidate = withdrawal_events(left), withdrawal_events(right)
    changes = []
    for key in sorted(baseline.keys() | candidate.keys()):
        before, after = baseline.get(key, []), candidate.get(key, [])
        if before != after:
            changes.append(
                {
                    "target": key[0],
                    "event": key[1],
                    "baseline": len(before),
                    "candidate": len(after),
                    "same_count_plan_changed": len(before) == len(after),
                }
            )
    return changes


def calls(step: dict[str, Any]) -> Counter[str]:
    return Counter(
        {
            "reconciliation_attempts": len(step["calls"]),
            "reconciliation_rejected": sum(call["rejected"] for call in step["calls"]),
            "projected_effects": len(step["effects"]),
            "notification_attempts": len(step.get("receiver_calls", [])),
            "notification_rejected": sum(
                call["result"] == "rejected" for call in step.get("receiver_calls", [])
            ),
        }
    )


def compare_steps(
    baseline: list[dict[str, Any]],
    candidate: list[dict[str, Any]],
    start_ms: int,
    historical: bool,
) -> dict[str, Any]:
    def timestamp(step: dict[str, Any]) -> dict[str, Any]:
        now = step["now_ms"]
        result = {"step": step["index"], "elapsed_ms": now - start_ms}
        if historical:
            result["utc"] = (EPOCH + timedelta(milliseconds=now)).isoformat(timespec="milliseconds")
        return result

    differences = []
    intervals = []
    open_interval = None
    totals = {"baseline": Counter(), "candidate": Counter()}
    previous_fields = (set(), set())
    for left, right in zip(baseline, candidate, strict=True):
        assert (left["index"], left["now_ms"]) == (right["index"], right["now_ms"])
        at = timestamp(left)
        before, after = desired(left), desired(right)
        fields = [
            {
                "target": key[0],
                "field": key[1],
                "change": "candidate_missing"
                if key not in after
                else "candidate_added"
                if key not in before
                else "value_changed",
            }
            for key in sorted(before.keys() | after.keys())
            if before.get(key, MISSING) != after.get(key, MISSING)
        ]
        left_removed = previous_fields[0] - before.keys()
        right_removed = previous_fields[1] - after.keys()
        previous_fields = (set(before), set(after))
        left_calls, right_calls = calls(left), calls(right)
        for side, counts in (("baseline", left_calls), ("candidate", right_calls)):
            for kind, count in counts.items():
                totals[side][kind] += count
        left_overrides, right_overrides = overrides(left), overrides(right)
        override_changes = [
            {
                "target": key,
                "baseline": left_overrides.get(key),
                "candidate": right_overrides.get(key),
            }
            for key in sorted(left_overrides.keys() | right_overrides.keys())
            if left_overrides.get(key) != right_overrides.get(key)
        ]
        changes = {
            "desired_fields": fields,
            "desired_field_withdrawals": [
                {"target": target, "field": field, "side": side}
                for side, removed in (
                    ("baseline", left_removed - right_removed),
                    ("candidate", right_removed - left_removed),
                )
                for target, field in sorted(removed)
            ],
            "reconciliation_withdrawals": compare_withdrawals(left, right),
            "call_counts": {
                kind: {"baseline": left_calls[kind], "candidate": right_calls[kind]}
                for kind in sorted(left_calls.keys() | right_calls.keys())
                if left_calls[kind] != right_calls[kind]
            },
            "overrides": override_changes,
        }
        if any(changes.values()):
            differences.append({"at": at, **changes})
            if open_interval is None:
                open_interval = {"first_changed": at}
                intervals.append(open_interval)
            open_interval["last_changed"] = at
        elif open_interval is not None:
            open_interval["next_unchanged"] = at
            open_interval = None
    if open_interval is not None:
        open_interval["next_unchanged"] = None
    return {"differences": differences, "changed_intervals": intervals, "call_totals": totals}


async def replay(
    request: Any,
    baseline: Path,
    candidate: Path,
    start: str | None,
    *,
    omit_alert_annotations: bool = False,
) -> dict[str, Any]:
    timeline, options = parse_request(request)
    start_ms = start_milliseconds(start)
    try:
        EPOCH + timedelta(
            milliseconds=start_ms + sum(step.get("advance_ms", 0) for step in timeline)
        )
    except OverflowError:
        raise ReplayInputError(
            "start plus timeline falls outside the supported date range"
        ) from None
    results = {}
    input_coverage = {}
    omitted_annotations = {}
    for side, path in (("baseline", baseline), ("candidate", candidate)):
        try:
            engine, omitted_annotations[side] = load_engine(
                path, start_ms, omit_alert_annotations=omit_alert_annotations
            )
            steps = await simulate_timeline(engine, timeline, **options)
        except (
            ValueError,
            KeyError,
            TypeError,
            ArithmeticError,
            RecursionError,
            RuntimeError,
            RuleLoadError,
            OSError,
            yaml.YAMLError,
        ) as exc:
            # Rule and simulator diagnostics can contain source values. Keep them out of stdout/stderr.
            message = str(exc) if isinstance(exc, ReplayInputError) else type(exc).__name__
            if type(exc) is ValueError and str(exc).startswith("Missing simulated selector"):
                message = "required simulated selector membership is missing"
            raise ReplayInputError(f"{side}: unable to simulate ({message})") from None
        results[side] = steps
        targets = {target for step in steps for target in step["active_targets"]}
        input_coverage[side] = coverage(engine, timeline, targets)

    return {
        "schema_version": 1,
        "steps": len(timeline),
        "coverage": input_coverage,
        **({"omitted_alert_annotations": omitted_annotations} if omit_alert_annotations else {}),
        "capture": {
            "steps_with_observed_updates": sum(bool(step.get("states")) for step in timeline),
            "steps_with_actual_updates": sum(bool(step.get("actual")) for step in timeline),
            "steps_with_clock_samples": sum(
                step.get("time_of_day") is not None for step in timeline
            ),
        },
        "uncertainty": [
            *([ANNOTATION_LIMITATION] if omit_alert_annotations else []),
            "Only supplied steps are evaluated. Recorder gaps, attribute completeness and "
            "same-timestamp ordering are unknown.",
            "Both runs share actual snapshots. Simulated calls do not change later inputs. "
            "Service ownership and counterfactual device feedback are unknown.",
            "Static field coverage is presence only and excludes selector dependencies and "
            "runtime-derived fields. Supplied selector memberships are fixed for the replay.",
            "Calls are counted by category. Effect outcomes and alert "
            "state are outside the comparison. Live integrations and unsupported device "
            "service mappings can differ.",
        ],
        **compare_steps(results["baseline"], results["candidate"], start_ms, start is not None),
    }


def print_text(report: dict[str, Any]) -> None:
    differences = report["differences"]
    intervals = report["changed_intervals"]
    print(f"{len(differences)}/{report['steps']} changed steps in {len(intervals)} intervals.")
    if counts := report.get("omitted_alert_annotations"):
        print(
            f"Omitted alert annotation values (baseline {counts['baseline']}, "
            f"candidate {counts['candidate']})."
        )
    for label, totals in report["call_totals"].items():
        print(
            f"{label.capitalize()} calls: "
            + ", ".join(f"{count} {kind.replace('_', ' ')}" for kind, count in totals.items())
        )
        row = report["coverage"][label]
        print(
            f"  Static input fields at first step: {row['static_fields_recorded_at_first_step']}/"
            f"{row['static_fields_required']}. Active targets without any actual: "
            f"{len(row['projected_targets_without_any_actual'])}/{row['projected_targets']}."
        )
    print(
        f"Actual snapshots supplied at {report['capture']['steps_with_actual_updates']}/"
        f"{report['steps']} steps."
    )
    for interval in intervals[:8]:
        first, last = interval["first_changed"], interval["last_changed"]
        begin = first.get("utc", f"+{first['elapsed_ms']} ms")
        end = last.get("utc", f"+{last['elapsed_ms']} ms")
        print(f"Steps {first['step']}–{last['step']} ({begin} to {end})")
    if len(intervals) > 8:
        print(f"{len(intervals) - 8} more intervals in JSON.")
    for key in (
        "desired_fields",
        "desired_field_withdrawals",
        "reconciliation_withdrawals",
        "call_counts",
        "overrides",
    ):
        count = sum(len(step[key]) for step in differences)
        if count:
            print(f"{key.replace('_', ' ').capitalize()}: {count}")
    for note in report["uncertainty"]:
        print(note)


def reject_json_constant(_: str) -> None:
    raise ReplayInputError("capture must use finite JSON numbers")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path, help="replay_capture JSON")
    parser.add_argument("baseline", type=Path, help="baseline rules YAML")
    parser.add_argument("candidate", type=Path, help="candidate rules YAML")
    parser.add_argument("--start", help="offset-aware ISO 8601 start")
    parser.add_argument("--format", choices=("text", "json"), default="text")
    parser.add_argument(
        "--omit-alert-annotations", action="store_true", help="omit alert annotation text"
    )
    args = parser.parse_args()
    try:
        request = json.loads(
            read_text(args.capture, MAX_CAPTURE_BYTES), parse_constant=reject_json_constant
        )
        report = asyncio.run(
            replay(
                request,
                args.baseline,
                args.candidate,
                args.start,
                omit_alert_annotations=args.omit_alert_annotations,
            )
        )
    except (ValueError, OSError, TypeError, OverflowError, RecursionError, yaml.YAMLError) as exc:
        # Keep user-supplied payloads and local paths out of diagnostics.
        message = (
            str(exc)
            if isinstance(exc, ReplayInputError)
            else f"invalid replay input ({type(exc).__name__})"
        )
        parser.exit(2, f"replay_diff: {message}\n")
    if args.format == "json":
        print(json.dumps(report, sort_keys=True, allow_nan=False))
    else:
        print_text(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
