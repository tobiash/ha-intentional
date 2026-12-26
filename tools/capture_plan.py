"""Plan an offline Recorder capture from one or two local rule files."""

import argparse
import json
from collections import defaultdict
from pathlib import Path

import yaml

from intentional.rule_model import RuleLoadError
from intentional.simulation import MAX_ACTUAL_STATES_PER_STEP, MAX_STATE_UPDATES_PER_STEP

if __package__:
    from .entity_ids import valid_entity_id
    from .replay_capture import ATTRIBUTE, RESERVED
    from .replay_diff import ReplayInputError, load_engine, static_dependencies
else:
    from entity_ids import valid_entity_id
    from replay_capture import ATTRIBUTE, RESERVED
    from replay_diff import ReplayInputError, load_engine, static_dependencies

CLOCK = "__time__.time_of_day"


def plan_capture(paths, *, omit_alert_annotations=False):
    fields = set()
    targets = set()
    limitations = set()
    clock = False
    omitted_count = 0
    for path in paths:
        if not path.is_file():
            raise ReplayInputError("expected a local regular rule file")
        engine, omitted = load_engine(path, 0, omit_alert_annotations=omit_alert_annotations)
        omitted_count += omitted
        required, selector_rules = static_dependencies(engine)
        fields.update(required)
        if selector_rules:
            limitations.add("selector_observations_need_memberships_and_fields")
        for rule in engine.loaded_rules():
            if rule.target:
                targets.add(rule.target)
            if rule.intent_selectors:
                limitations.add("selector_targets_need_memberships")
            if rule.generators:
                limitations.add("generator_samples_are_not_captured")
            if rule.effects:
                limitations.add("effect_targets_are_not_planned")
            if rule.dynamic_hold_after and rule.dynamic_hold_after.adjustments:
                clock = True

    observations = defaultdict(set)
    inferred = []
    unsupported = []
    for key in sorted(fields - {CLOCK}):
        entity, _, field = key.rpartition(".")
        if not valid_entity_id(entity, ascii_only=True) or not ATTRIBUTE.fullmatch(field):
            # Invalid names may contain arbitrary source text.
            limitations.add("invalid_observation_names_omitted")
            continue
        if field == "changed":
            observations.setdefault(entity, set())
            inferred.append(key)
        elif field in {"state", "availability"}:
            observations.setdefault(entity, set())
        elif field in RESERVED:
            unsupported.append(key)
        else:
            observations[entity].add(field)

    if (
        len(observations) > MAX_ACTUAL_STATES_PER_STEP
        or sum(2 + len(attributes) for attributes in observations.values())
        > MAX_STATE_UPDATES_PER_STEP
    ):
        raise ReplayInputError("observations exceed replay_capture per-step limits")
    if any(not valid_entity_id(target, ascii_only=True) for target in targets):
        limitations.add("invalid_target_names_omitted")
    targets = {target for target in targets if valid_entity_id(target, ascii_only=True)}
    return {
        "observations": {entity: sorted(names) for entity, names in observations.items()},
        "literal_actual_targets": sorted(targets),
        "clock_required": clock or CLOCK in fields,
        "inferred_change_pulses": inferred,
        "unsupported_fields": unsupported,
        "limitations": sorted(limitations),
        **({"omitted_alert_annotations": omitted_count} if omit_alert_annotations else {}),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path, nargs="?")
    parser.add_argument(
        "--omit-alert-annotations", action="store_true", help="Replace alert annotation text"
    )
    args = parser.parse_args()
    try:
        paths = [args.baseline]
        if args.candidate is not None:
            paths.append(args.candidate)
        plan = plan_capture(paths, omit_alert_annotations=args.omit_alert_annotations)
    except ReplayInputError as exc:
        parser.exit(2, f"capture_plan: {exc}\n")
    except (
        ValueError,
        KeyError,
        TypeError,
        ArithmeticError,
        RuntimeError,
        RuleLoadError,
        OSError,
        yaml.YAMLError,
    ):
        parser.exit(2, "capture_plan: invalid or unreadable rule file\n")
    print(json.dumps(plan, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
