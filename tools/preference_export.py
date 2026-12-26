"""Export recent evidence for one light for offline preference review."""

import argparse
import http.client
import json
import os
import re
import shlex
import shutil
import sys
import tempfile
from datetime import UTC, datetime, timedelta
from ipaddress import IPv6Address
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

if __package__:
    from . import replay_capture
    from .entity_ids import valid_entity_id
    from .preference_learning import SESSION
else:
    import replay_capture
    from entity_ids import valid_entity_id
    from preference_learning import SESSION

CaptureError = replay_capture.CaptureError

EVENT_LIMIT = 500
MILLISECOND = timedelta(milliseconds=1)
SESSION_MARGIN = SESSION * MILLISECOND
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
EVENT_KINDS = {
    "cause_changed",
    "cause_released",
    "manual_override",
    "manual_cleared",
    "service_applied",
    "service_failed",
    "service_denied_target_policy",
    "service_target_policy_recovered",
    "withdraw_skipped_target_policy",
    "withdraw_cancelled_user_change",
}


def credentials():
    raw = os.environ.get("HASS_URL", "")
    token = os.environ.get("HASS_TOKEN", "")
    try:
        # Reject invalid raw syntax before urlsplit can normalize it.
        if len(raw) > 1024 or not re.fullmatch(
            r"https://(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?/?",
            raw,
        ):
            raise ValueError
        origin = urlsplit(raw)
        if origin.netloc.startswith("["):
            IPv6Address(origin.hostname)
        elif not all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
            for label in origin.hostname.removesuffix(".").split(".")
        ):
            raise ValueError
        if (
            origin.port == 0
            or len(token) > 4096
            or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", token)
        ):
            raise ValueError
    except ValueError:
        raise CaptureError(
            "Set HASS_URL to an HTTPS origin and HASS_TOKEN to an admin token."
        ) from None
    return origin, {"HASS_URL": raw, "HASS_TOKEN": token}


def fetch_events(origin, token, target, since, until):
    query = urlencode(
        {
            "target": target,
            "since_ms": since,
            "until_ms": until,
            "limit": EVENT_LIMIT,
        }
    )
    connection = http.client.HTTPSConnection(origin.hostname, origin.port, timeout=10)
    try:
        connection.request(
            "GET",
            "/api/intentional/decision_log?" + query,
            headers={"Authorization": "Bearer " + token},
        )
        with connection.getresponse() as response:
            if response.status != 200:
                raise CaptureError(f"Decision log GET returned HTTP {response.status}.")
            try:
                document = replay_capture.read_history(response)
            except CaptureError:
                raise CaptureError(
                    "Decision log exceeds the input limit or is invalid JSON."
                ) from None
    except (OSError, http.client.HTTPException, UnicodeError):
        raise CaptureError("Decision log GET failed.") from None
    finally:
        connection.close()

    rows = document.get("events") if isinstance(document, dict) else None
    if (
        not isinstance(rows, list)
        or type(document.get("count")) is not int
        or document["count"] != len(rows)
        or type(document.get("capacity")) is not int
        or document["capacity"] < len(rows)
        or type(document.get("persistent")) is not bool
    ):
        raise CaptureError("Malformed decision log response.")
    if len(rows) >= EVENT_LIMIT or document["capacity"] == len(rows):
        raise CaptureError("Decision log may be truncated. Retry with fewer hours.")

    events = []
    for row in rows:
        if not isinstance(row, dict):
            raise CaptureError("Malformed decision log event.")
        at, kind = row.get("timestamp_ms"), row.get("kind")
        if (
            row.get("target") != target
            or type(at) is not int
            or not since <= at < until
            or not isinstance(kind, str)
            or kind not in EVENT_KINDS
            or "source" not in row
            or row["source"] not in (None, "rule", "manual")
            or type(row.get("withdraw")) is not bool
        ):
            raise CaptureError("Malformed or out-of-range decision log event.")
        events.append(
            {key: row[key] for key in ("timestamp_ms", "target", "source", "kind", "withdraw")}
        )
    return {"events": events}


def validate_history(history, target):
    if not isinstance(history, list) or len(history) > 1:
        raise CaptureError("Expected Recorder history for one light.")
    for series in history:
        if not isinstance(series, list):
            raise CaptureError("Malformed Recorder series.")
        for row in series:
            if (
                not isinstance(row, dict)
                or row.get("entity_id") != target
                or row.get("state") not in ("on", "off", "unavailable", "unknown")
                or not isinstance(row.get("attributes"), dict)
            ):
                raise CaptureError("Malformed Recorder light snapshot.")
            brightness = row["attributes"].get("brightness")
            if brightness is not None and (
                type(brightness) is not int or not 0 <= brightness <= 255
            ):
                raise CaptureError("Malformed Recorder brightness.")


def recorder_history(start, end, target, allowlist, environment):
    history = replay_capture.fetch_history(start, end, allowlist, environment=environment)
    validate_history(history, target)

    # Recorder selects its baseline strictly before the request start and
    # changes strictly after it. Probe one microsecond later to obtain the
    # missing state at start, keeping the main response's later changes.
    probe_at = start + timedelta(microseconds=1)
    probe = replay_capture.fetch_history(probe_at, probe_at, allowlist, environment=environment)
    validate_history(probe, target)
    baseline = replay_capture.collect(probe, allowlist, probe_at)[target]
    if not baseline:
        raise CaptureError("Recorder has no start snapshot. Coverage may be incomplete.")
    rows = [
        row
        for series in history
        for row in series
        if replay_capture.instant(row.get("last_updated", row.get("last_changed"))) > start
    ]
    return [
        [
            {"entity_id": target, "last_updated": start.isoformat(), **baseline[max(baseline)]},
            *rows,
        ]
    ]


def write_exports(timeline, events):
    directory = Path(tempfile.mkdtemp(prefix="preference-export-", dir=Path.cwd()))
    try:
        for name, document in (("timeline.json", timeline), ("events.json", events)):
            with open(
                directory / name,
                "x",
                encoding="utf-8",
                opener=lambda path, flags: os.open(path, flags, 0o600),
            ) as stream:
                json.dump(document, stream, allow_nan=False)
                stream.write("\n")
    except (OSError, ValueError):
        shutil.rmtree(directory)
        raise
    return directory


def main():
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("--target", required=True, action="append", metavar="LIGHT")
    cli.add_argument("--hours", required=True, type=int, help="Recent whole hours (2–168)")
    cli.add_argument("--timezone", required=True, help="Home Assistant IANA zone")
    args = cli.parse_args()
    if len(args.target) != 1 or not valid_entity_id(
        args.target[0], domains=("light",), ascii_only=True
    ):
        cli.error("select exactly one light with --target")
    if not 2 <= args.hours <= 168:
        cli.error("--hours must be between 2 and 168")
    target = args.target[0]

    try:
        zone = ZoneInfo(args.timezone)
        origin, environment = credentials()
        now = datetime.now(UTC)
        end = now.replace(microsecond=now.microsecond // 1000 * 1000)
        start = end - timedelta(hours=args.hours)
        allowlist = {target: {"brightness"}}
        history = recorder_history(start, end, target, allowlist, environment)
        review_start = start + SESSION_MARGIN
        timeline, _ = replay_capture.capture(
            history, allowlist, review_start, end - SESSION_MARGIN, zone
        )
        events = fetch_events(
            origin,
            environment["HASS_TOKEN"],
            target,
            (start - EPOCH) // MILLISECOND,
            (end - EPOCH) // MILLISECOND + 1,
        )
        directory = write_exports(timeline, events)
    except CaptureError as exc:
        cli.exit(1, f"Export failed. {exc}\n")
    except ZoneInfoNotFoundError:
        cli.exit(1, "Export failed. Select an installed IANA timezone.\n")
    except (ValueError, OverflowError):
        cli.exit(1, "Export failed. Invalid timezone or history exceeds supported limits.\n")
    except OSError:
        cli.exit(1, "Export failed. Could not write private local files.\n")

    print(
        "Warning: Recorder and decision-log retention or restarts can leave gaps. "
        "These APIs cannot verify complete coverage.",
        file=sys.stderr,
    )
    learner = Path(__file__).resolve().with_name("preference_learning.py")
    print(
        shlex.join(
            [
                sys.executable,
                str(learner),
                "--events",
                str(directory / "events.json"),
                "--capture",
                review_start.isoformat(timespec="milliseconds"),
                str(directory / "timeline.json"),
                "--target",
                target,
                "--timezone",
                args.timezone,
            ]
        )
    )


if __name__ == "__main__":
    main()
