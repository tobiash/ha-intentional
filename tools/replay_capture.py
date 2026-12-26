"""Convert Home Assistant recorder exports into local simulation requests."""

from __future__ import annotations

import argparse
import http.client
import json
import math
import os
import re
import sys
from collections import defaultdict
from datetime import timedelta
from pathlib import Path
from urllib.parse import quote, urlencode, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from intentional.simulation import MAX_ACTUAL_STATES_PER_STEP, validate_simulation_input

if __package__:
    from .entity_ids import valid_entity_id
    from .offset_timestamps import parse_utc_timestamp
else:
    from entity_ids import valid_entity_id
    from offset_timestamps import parse_utc_timestamp

MAX_BYTES = 8 * 1024 * 1024
ATTRIBUTE = re.compile(r"[a-z][a-z0-9_]{0,63}", re.ASCII)
RESERVED = {"state", "changed", "triggered", "user_id", "context", "availability"}


class CaptureError(ValueError):
    """An error safe to display without source data."""


def instant(value):
    try:
        return parse_utc_timestamp(value)
    except ValueError as exc:
        raise CaptureError(str(exc)) from None


def read_history(stream):
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise CaptureError("History exceeds the 8 MiB input limit.")
    try:
        return json.loads(data)
    except (ValueError, RecursionError):
        raise CaptureError("History must be valid JSON.") from None


def _get_history(start, end, allowlist, environment):
    # Recorder uses an exclusive end; keep capture inclusive at microsecond precision.
    recorder_end = end + timedelta(microseconds=1)
    try:
        raw_origin = environment.get("HASS_URL", "")
        if any(char.isspace() or not char.isprintable() for char in raw_origin):
            raise ValueError
        origin = urlsplit(raw_origin)
        token = environment.get("HASS_TOKEN", "")
        if (
            origin.scheme not in {"https", "http"}
            or not origin.hostname
            or origin.username is not None
            or origin.path not in {"", "/"}
            or origin.query
            or origin.fragment
            or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", token)
        ):
            raise ValueError
        connection_type = (
            http.client.HTTPSConnection if origin.scheme == "https" else http.client.HTTPConnection
        )
        connection = connection_type(origin.hostname, origin.port, timeout=15)
    except ValueError:
        raise CaptureError(
            "Set HASS_URL to an HTTP(S) origin and HASS_TOKEN to a bearer token."
        ) from None

    query = {
        "filter_entity_id": ",".join(sorted(allowlist)),
        "end_time": recorder_end.isoformat(),
    }
    if any(allowlist.values()):
        query["significant_changes_only"] = "0"
    else:
        query["no_attributes"] = "1"
    path = "/api/history/period/" + quote(start.isoformat(), safe="") + "?" + urlencode(query)
    try:
        connection.request("GET", path, headers={"Authorization": "Bearer " + token})
        with connection.getresponse() as response:
            if response.status != 200:
                raise CaptureError(f"History GET returned HTTP {response.status}.")
            return read_history(response)
    except (OSError, http.client.HTTPException, UnicodeError):
        raise CaptureError("History GET failed.") from None
    finally:
        connection.close()


def safe_scalar(value):
    if value is None or isinstance(value, bool):
        return True
    if isinstance(value, (int, float)):
        return abs(value) <= 1e100 and math.isfinite(value)
    return isinstance(value, str) and len(value) <= 255 and value.isprintable()


def collect(history, allowlist, end, *, after=None):
    if not isinstance(history, list):
        raise CaptureError("Expected a list of history series.")
    samples = defaultdict(dict)
    for series in history:
        if not isinstance(series, list):
            raise CaptureError("Expected a list of history rows in each series.")
        for row in series:
            if not isinstance(row, dict) or not isinstance(row.get("entity_id"), str):
                raise CaptureError("Expected full history rows with entity IDs.")
            entity = row["entity_id"]
            if entity not in allowlist:
                continue
            at = instant(row.get("last_updated", row.get("last_changed")))
            if at > end or (after is not None and at <= after):
                continue
            state = row.get("state")
            if not isinstance(state, str) or not state or not safe_scalar(state):
                raise CaptureError("An allowed entity has an invalid state.")
            attributes = row.get("attributes", {})
            if allowlist[entity] and not isinstance(attributes, dict):
                raise CaptureError("An allowed entity has invalid attributes.")
            selected = {
                name: attributes[name] for name in sorted(allowlist[entity]) if name in attributes
            }
            if not all(map(safe_scalar, selected.values())):
                raise CaptureError("Selected attributes must be bounded JSON scalars.")
            sample = {"state": state, "attributes": selected}
            if at in samples[entity] and samples[entity][at] != sample:
                raise CaptureError("Conflicting history rows share an entity and timestamp.")
            samples[entity][at] = sample
    return samples


def fetch_history(start, end, allowlist, *, environment=os.environ, validate=None):
    history = _get_history(start, end, allowlist, environment)
    if validate is not None:
        validate(history)
    changes = collect(history, allowlist, end, after=start)
    del history

    # Recorder selects its baseline strictly before the request start and
    # changes strictly after it. Its baseline may be stamped at the query
    # start. Probe one microsecond later and take later changes from the
    # main response, where a real change at start + 1 µs is still visible.
    probe_at = start + timedelta(microseconds=1)
    probe = _get_history(probe_at, probe_at, allowlist, environment)
    if validate is not None:
        validate(probe)
    baselines = collect(probe, allowlist, probe_at)

    result = []
    for entity in sorted(allowlist):
        samples = changes[entity]
        if baseline := baselines[entity]:
            samples[start] = baseline[max(baseline)]
        if samples:
            result.append(
                [
                    {"entity_id": entity, "last_updated": at.isoformat(), **sample}
                    for at, sample in sorted(samples.items())
                ]
            )
    return result


def observed_fields(entity, snapshot, attributes):
    state = snapshot["state"]
    availability = state.lower()
    if availability in {"unknown", "unavailable"}:
        return {f"{entity}.availability": availability}
    return {
        f"{entity}.state": state,
        f"{entity}.availability": "available",
        **{f"{entity}.{name}": snapshot["attributes"].get(name) for name in sorted(attributes)},
    }


def capture(history, allowlist, start, end, zone, *, allow_missing=False):
    samples = collect(history, allowlist, end)
    # Keep both boundary steps, including when there are no recorded changes.
    changes = {start: {}, end: {}}
    initial_fields = {}
    missing = 0
    for entity in sorted(allowlist):
        baseline = None
        for at, snapshot in sorted(samples[entity].items()):
            if at <= start:
                baseline = snapshot
                initial_fields.update(observed_fields(entity, snapshot, allowlist[entity]))
            else:
                changes.setdefault(at, {})[entity] = snapshot
        if baseline is None:
            missing += 1
        else:
            changes[start][entity] = baseline
    if missing and not allow_missing:
        raise CaptureError(
            f"{missing} selected entities lack a start snapshot. Use --allow-missing for partial coverage."
        )

    timeline = []
    previous_ms = 0
    for at, snapshots in sorted(changes.items()):
        elapsed_ms = (at - start) // timedelta(milliseconds=1)
        states = initial_fields if at == start else {}
        if at != start:
            for entity, snapshot in snapshots.items():
                states.update(observed_fields(entity, snapshot, allowlist[entity]))
        timeline.append(
            {
                "advance_ms": elapsed_ms - previous_ms,
                "time_of_day": at.astimezone(zone).strftime("%H:%M"),
                "states": states,
                "actual": snapshots,
            }
        )
        previous_ms = elapsed_ms
    validate_simulation_input(timeline, {})
    return {"timeline": timeline}, missing


def parser():
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    source = cli.add_mutually_exclusive_group(required=True)
    source.add_argument("--history", type=Path, help="Local full-history JSON")
    source.add_argument("--fetch", action="store_true", help="Opt in to two Home Assistant GETs")
    cli.add_argument("--entity", action="append", required=True, help="Allowed entity, repeatable")
    cli.add_argument("--attribute", action="append", default=[], metavar="ENTITY:NAME")
    cli.add_argument("--start", required=True, help="Inclusive ISO timestamp with offset")
    cli.add_argument("--end", required=True, help="Inclusive ISO timestamp with offset")
    cli.add_argument("--timezone", required=True, help="IANA zone for simulator clock")
    cli.add_argument("--allow-missing", action="store_true", help="Allow missing start snapshots")
    return cli


def main():
    cli = parser()
    args = cli.parse_args()
    try:
        if len(args.entity) > MAX_ACTUAL_STATES_PER_STEP or not all(
            valid_entity_id(entity, ascii_only=True) for entity in args.entity
        ):
            raise CaptureError("Select up to 100 valid entity IDs.")
        allowlist = {entity: set() for entity in args.entity}
        for item in args.attribute:
            entity, _, name = item.partition(":")
            if entity not in allowlist or not ATTRIBUTE.fullmatch(name) or name in RESERVED:
                raise CaptureError(
                    "Select attributes using an allowed entity and a valid field name."
                )
            allowlist[entity].add(name)
        start, end = instant(args.start), instant(args.end)
        if not timedelta(milliseconds=1) <= end - start <= timedelta(days=7):
            raise CaptureError("Select a range from 1 millisecond through 7 days.")
        try:
            zone = ZoneInfo(args.timezone)
        except (ValueError, ZoneInfoNotFoundError):
            raise CaptureError("Select a valid installed IANA timezone.") from None
        if args.fetch:
            history = fetch_history(start, end, allowlist)
        else:
            with args.history.open("rb") as stream:
                history = read_history(stream)
        result, missing = capture(
            history, allowlist, start, end, zone, allow_missing=args.allow_missing
        )
    except CaptureError as exc:
        cli.exit(1, f"Capture failed. {exc}\n")
    except (ValueError, OverflowError):
        cli.exit(1, "Capture failed. History or timeline exceeds supported limits.\n")
    except OSError:
        cli.exit(1, "Capture failed. Could not read the local history file.\n")
    if missing:
        print(f"Partial coverage for {missing} entities at the start.", file=sys.stderr)
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
