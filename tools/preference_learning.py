"""Review repeated light dimming in local decision-log and replay-capture exports."""

import argparse
import json
import sys
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

if __package__:
    from .entity_ids import valid_entity_id
    from .offset_timestamps import parse_utc_timestamp
else:
    from entity_ids import valid_entity_id
    from offset_timestamps import parse_utc_timestamp

EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
SECOND = 1000
MINUTE = 60 * SECOND
DAY = 1440 * MINUTE
BEFORE = 10 * SECOND
AFTER = 15 * SECOND
MATCH = 3 * SECOND
SESSION = 30 * MINUTE
MIN_DIM = 26  # Approximately ten percentage points on HA's native 0–255 scale.
MAX_SPREAD = 12


def read_json(path):
    with Path(path).open("rb") as stream:
        return json.load(stream)


def start_ms(value):
    instant = parse_utc_timestamp(value, milliseconds=True)
    return (instant - EPOCH) // timedelta(milliseconds=1)


class Capture:
    def __init__(self, start, document, entities, zone):
        steps = document.get("timeline") if isinstance(document, dict) else None
        if not isinstance(steps, list) or len(steps) < 2:
            raise ValueError("Expected replay_capture timeline with both boundary steps.")
        self.start = start
        self.times = {entity: [] for entity in entities}
        self.samples = {entity: [] for entity in entities}
        at = start
        for index, step in enumerate(steps):
            advance = step.get("advance_ms") if isinstance(step, dict) else None
            if type(advance) is not int or advance < 0 or (index == 0 and advance != 0):
                raise ValueError("Invalid timeline advance_ms or missing zero-time baseline.")
            at += advance
            if "time_of_day" in step:
                local = (EPOCH + timedelta(milliseconds=at)).astimezone(zone)
                if step["time_of_day"] != local.strftime("%H:%M"):
                    raise ValueError("Capture clock disagrees with START and --timezone.")
            actual = step.get("actual")
            if not isinstance(actual, dict) or at - start > 7 * DAY:
                raise ValueError("Expected actual snapshots and a capture of at most seven days.")
            for entity in entities.intersection(actual):
                times = self.times[entity]
                if times and times[-1] == at:
                    # Replay capture floors timestamps to milliseconds. The
                    # collided snapshot is ambiguous until a clean update.
                    self.samples[entity][-1] = None
                    continue
                times.append(at)
                self.samples[entity].append(actual[entity])
        if at <= start:
            raise ValueError("Capture duration must be positive.")
        # Check the final instant even when snapshots omit the local clock.
        EPOCH + timedelta(milliseconds=at)
        self.end = at

    def window(self, entity, left, right):
        times = self.times[entity]
        baseline = bisect_right(times, left) - 1
        if baseline < 0:
            return []
        end = bisect_right(times, right)
        return zip(times[baseline:end], self.samples[entity][baseline:end], strict=True)


def brightness(snapshot):
    if not isinstance(snapshot, dict) or snapshot.get("state") != "on":
        return None
    attributes = snapshot.get("attributes")
    value = attributes.get("brightness") if isinstance(attributes, dict) else None
    return value if type(value) is int and 1 <= value <= 255 else None


def evidence(capture, target, at, context):
    left, right = at - BEFORE, at + AFTER
    if context:
        entity, expected = context
        states = [
            snapshot.get("state") if isinstance(snapshot, dict) else None
            for _, snapshot in capture.window(entity, left, right)
        ]
        if states and all(state == ("off" if expected == "on" else "on") for state in states):
            return "outside context", None
        if not states or any(state != expected for state in states):
            return "missing or changing context", None
    samples = [
        (time, brightness(snapshot)) for time, snapshot in capture.window(target, left, right)
    ]
    if not samples or any(value is None for _, value in samples):
        return "missing or invalid brightness", None
    baseline = samples[0][1]
    changes = [
        (time, value)
        for (_, previous), (time, value) in zip(samples, samples[1:], strict=False)
        if previous != value
    ]
    if len(changes) != 1 or abs(changes[0][0] - at) > MATCH:
        return "no unique brightness change near override", None
    final = changes[0][1]
    if baseline - final < MIN_DIM:
        return "no substantial dimming", None
    return None, (baseline, final)


def analyze(document, captures, targets, zone, context):
    events = document.get("events") if isinstance(document, dict) else document
    if not isinstance(events, list) or any(not isinstance(row, dict) for row in events):
        raise ValueError("Expected a decision-log events array.")
    captures = sorted(captures, key=lambda capture: capture.start)
    if any(a.end > b.start for a, b in zip(captures, captures[1:], strict=False)):
        raise ValueError("Capture ranges must not overlap.")
    by_target = defaultdict(set)
    competing = defaultdict(set)
    for row in events:
        target = row.get("target")
        if not isinstance(target, str) or target not in targets:
            continue
        at = row.get("timestamp_ms")
        if type(at) is not int or at < 0:
            raise ValueError("Selected target has an invalid decision-log timestamp_ms.")
        kind = row.get("kind")
        if (
            kind == "manual_override"
            and row.get("source") == "manual"
            and row.get("withdraw") is not True
        ):
            by_target[target].add(at)
        elif (
            kind == "manual_cleared"
            or (kind in ("cause_changed", "cause_released") and row.get("source") != "manual")
            or kind == "manual_override"
            or (
                isinstance(kind, str)
                and kind.startswith(("service_", "withdraw_"))
                and (
                    row.get("source") != "manual"
                    or row.get("withdraw") is True
                    or kind != "service_applied"
                )
            )
        ):
            competing[target].add(at)

    starts = [capture.start for capture in captures]
    buckets = defaultdict(list)
    rejected = defaultdict(Counter)
    blocked = set()
    for target in sorted(targets):
        overrides = sorted(by_target[target])
        conflicts = sorted(competing[target])
        for index, at in enumerate(overrides):
            capture_index = bisect_right(starts, at - BEFORE) - 1
            if capture_index < 0 or captures[capture_index].end < at + AFTER:
                rejected[target]["outside complete capture window"] += 1
                continue
            local = (EPOCH + timedelta(milliseconds=at)).astimezone(zone)
            key = (target, local.hour // 3 * 3)
            capture = captures[capture_index]
            reason, dimming = evidence(capture, target, at, context)
            if reason == "outside context":
                rejected[target][reason] += 1
                continue
            previous = overrides[index - 1 : index] if index else []
            following = overrides[index + 1 : index + 2]
            if any(abs(other - at) <= SESSION for other in previous + following):
                reason = "multiple overrides in one session"
            conflict_index = bisect_right(conflicts, at - BEFORE - 1)
            if conflict_index < len(conflicts) and conflicts[conflict_index] <= at + AFTER:
                reason = "competing decision-log event"
            # A change near a bucket boundary must stay in the proposed window.
            local_window = [
                (EPOCH + timedelta(milliseconds=t)).astimezone(zone)
                for t in (at - BEFORE, at + AFTER)
            ]
            if any(
                (t.date(), t.hour // 3 * 3, t.utcoffset())
                != (local.date(), key[1], local.utcoffset())
                for t in local_window
            ):
                reason = "window crosses a local time boundary"
            if reason:
                rejected[target][reason] += 1
                blocked.add(key)
            else:
                buckets[key].append((local.date(), *dimming))
    return buckets, rejected, blocked


def clock(hour):
    return f"{hour % 24:02d}:00"


def review(targets, buckets, rejected, blocked, zone, context):
    context_text = f", while {context[0]}={context[1]}" if context else ""
    lines = [
        f"Local time in {zone}{context_text}.",
        "Override records can include drift or commands. Actor and cause are unverified.",
    ]
    rules = []
    windows = {}
    for target in sorted(targets):
        keys = sorted(key for key in buckets.keys() | blocked if key[0] == target)
        if not keys:
            lines.append(f"{target}: abstain. No usable sessions.")
        for key in keys:
            hour = key[1]
            sessions = buckets[key]
            days = len({day for day, _, _ in sessions})
            label = f"{target} {clock(hour)}–{clock(hour + 3)}"
            if key in blocked or days < 3:
                reason = "Conflicting or incomplete evidence." if key in blocked else "Need 3 days."
                day_label = "day" if days == 1 else "days"
                lines.append(
                    f"{label} abstained. {len(sessions)} qualifying sessions on {days} {day_label}. "
                    f"{reason}"
                )
                continue
            baselines = [before for _, before, _ in sessions]
            finals = [after for _, _, after in sessions]
            cap = (100 * max(finals) + 254) // 255
            if max(finals) - min(finals) > MAX_SPREAD or any(
                before * 100 < (cap + 10) * 255 for before in baselines
            ):
                lines.append(
                    f"{label}: abstain. No consistent upper bound at least 10 points below all baselines."
                )
                continue
            lines.append(
                f"{label}: consider a {cap}% brightness cap. {len(sessions)} sessions "
                f"on {days} days, observed brightness {min(baselines)}–{max(baselines)}/255 before "
                f"and {min(finals)}–{max(finals)}/255 after."
            )
            name = f"learned_cap_{target.removeprefix('light.')}_{hour:02d}"
            windows[name] = {"from": clock(hour), "until": clock(hour + 3)}
            condition = {"time_window": {"in": name}}
            if context:
                condition[context[0]] = context[1]
            rules.append(
                {
                    "id": name,
                    "authority": "sensor",
                    "while": condition,
                    "intent": {target: {"brightness_pct": {"max": cap}}},
                }
            )
        if rejected[target]:
            details = ", ".join(
                f"{count} {reason}" for reason, count in sorted(rejected[target].items())
            )
            lines.append(f"{target} excluded records: {details}.")
    if rules:
        lines.append(
            "The cap uses the highest observed endpoint rounded up. "
            "Coverage is limited to the supplied exports. Review and simulate with existing rules."
        )
    return "\n".join(lines), {"time_windows": windows, "rules": rules}


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--events", required=True, help="Local decision-log JSON export")
    parser.add_argument(
        "--capture",
        nargs=2,
        action="append",
        required=True,
        metavar=("START", "TIMELINE"),
        help="ISO start with offset and local timeline JSON",
    )
    parser.add_argument(
        "--target", action="append", required=True, help="Allowed light, repeatable"
    )
    parser.add_argument("--timezone", required=True, help="Home Assistant IANA timezone")
    parser.add_argument("--context", help="Optional input_boolean.example=on or =off")
    parser.add_argument(
        "--draft", action="store_true", help="Print review-only rules JSON to stdout"
    )
    args = parser.parse_args()
    targets = set(args.target)
    context = None
    if not all(valid_entity_id(target, domains=("light",), ascii_only=True) for target in targets):
        parser.error("--target must be a light entity ID")
    if args.context is not None:
        entity, _, state = args.context.partition("=")
        if state not in ("on", "off") or not valid_entity_id(
            entity, domains=("input_boolean",), ascii_only=True
        ):
            parser.error("--context must be input_boolean.ENTITY=on or =off")
        context = entity, state
    entities = targets | ({context[0]} if context else set())
    try:
        zone = ZoneInfo(args.timezone)
    except (ValueError, ZoneInfoNotFoundError, OSError):
        parser.exit(2, "Select a valid installed IANA timezone.\n")
    try:
        captures = [
            Capture(start_ms(start), read_json(path), entities, zone)
            for start, path in args.capture
        ]
        buckets, rejected, blocked = analyze(
            read_json(args.events), captures, targets, zone, context
        )
        report, draft = review(targets, buckets, rejected, blocked, zone, context)
    except (OSError, OverflowError, UnicodeError, json.JSONDecodeError):
        parser.exit(2, "Could not read the exports or timestamps. Check the input arguments.\n")
    except ValueError as exc:
        parser.exit(2, f"{exc}\n")
    print(report, file=sys.stderr if args.draft else sys.stdout)
    if args.draft and draft["rules"]:
        print(json.dumps(draft, indent=2))


if __name__ == "__main__":
    main()
