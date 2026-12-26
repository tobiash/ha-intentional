import io
import json
import shlex
import stat
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, unquote, urlsplit

import pytest

from tools import preference_export as export

TARGET = "light.office"
NOW = datetime(2026, 1, 4, 21, 0, 0, 123456, tzinfo=UTC)
START = NOW.replace(microsecond=123000) - timedelta(hours=72)


class FixedClock(datetime):
    @classmethod
    def now(cls, tz):
        return NOW.astimezone(tz)


class Response(io.BytesIO):
    status = 200

    def __init__(self, value):
        super().__init__(json.dumps(value).encode())


@pytest.fixture
def run_export(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("HASS_URL", "https://ha.example:8123")
    monkeypatch.setenv("HASS_TOKEN", "test-token")
    monkeypatch.setattr(export, "datetime", FixedClock)
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "preference_export",
            "--target",
            TARGET,
            "--hours",
            "72",
            "--timezone",
            "UTC",
        ],
    )
    calls = []

    def run(history, events, *, status=200):
        class Connection:
            def __init__(self, host, port, *, timeout):
                assert (host, port) == ("ha.example", 8123)
                assert 0 < timeout <= 15

            def request(self, method, path, *, headers):
                assert method == "GET"
                assert headers == {"Authorization": "Bearer test-token"}
                self.path = urlsplit(path)
                calls.append(self.path)

            def getresponse(self):
                if self.path.path.startswith("/api/history/period/"):
                    start = datetime.fromisoformat(unquote(self.path.path.rsplit("/", 1)[1]))
                    end = datetime.fromisoformat(parse_qs(self.path.query)["end_time"][0])
                    rows = history[0] if history else []
                    times = [(datetime.fromisoformat(row["last_updated"]), row) for row in rows]
                    prior = [row for at, row in times if at < start]
                    baseline = [dict(prior[-1], last_updated=start.isoformat())] if prior else []
                    matching = baseline + [row for at, row in times if start < at < end]
                    return Response([matching] if matching else [])
                assert self.path.path == "/api/intentional/decision_log"
                response = Response(events)
                response.status = status
                return response

            def close(self):
                pass

        monkeypatch.setattr(export.http.client, "HTTPSConnection", Connection)
        export.main()

    return run, calls


def snapshot(at, brightness):
    return {
        "entity_id": TARGET,
        "state": "on",
        "last_updated": at.isoformat(),
        "attributes": {"brightness": brightness, "friendly_name": "private name"},
        "context": {"user_id": "private user"},
    }


def decision(at, kind="manual_override"):
    return {
        "timestamp_ms": (at - export.EPOCH) // export.MILLISECOND,
        "target": TARGET,
        "kind": kind,
        "source": "manual",
        "withdraw": False,
        "rule_id": "private rule",
        "policy_code": "private policy",
    }


def envelope(events):
    return {"count": len(events), "capacity": 1024, "persistent": False, "events": events}


@pytest.mark.parametrize("competing", [False, True])
def test_export_runs_real_learner(run_export, tmp_path, capsys, competing):
    run, calls = run_export
    rows = [snapshot(START - timedelta(seconds=1), 100), snapshot(START, 200)]
    events = []
    for day in range(3):
        at = START.replace(hour=21, minute=35) + timedelta(days=day)
        rows.extend([snapshot(at, 100), snapshot(at + timedelta(minutes=5), 200)])
        events.append(decision(at))
        if competing:
            events.append(decision(at, "manual_cleared"))
    run([rows], envelope(list(reversed(events))))
    result = capsys.readouterr()
    assert "retention" in result.err
    (directory,) = tmp_path.iterdir()
    assert stat.S_IMODE(directory.stat().st_mode) == 0o700
    for path in directory.iterdir():
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        assert "private" not in path.read_text()
    assert unquote(calls[0].path).endswith(START.isoformat())
    history_query = parse_qs(calls[0].query)
    assert history_query["filter_entity_id"] == [TARGET]
    assert history_query["significant_changes_only"] == ["0"]
    assert history_query["end_time"] == [NOW.replace(microsecond=123001).isoformat()]
    probe_at = START + timedelta(microseconds=1)
    assert unquote(calls[1].path).endswith(probe_at.isoformat())
    assert parse_qs(calls[1].query)["end_time"] == [
        (probe_at + timedelta(microseconds=1)).isoformat()
    ]
    assert parse_qs(calls[2].query) == {
        "target": [TARGET],
        "limit": ["500"],
        "since_ms": [str((START - export.EPOCH) // export.MILLISECOND)],
        "until_ms": [str((NOW - export.EPOCH) // export.MILLISECOND + 1)],
    }
    command = shlex.split(result.out)
    assert command[command.index("--capture") + 1] == (START + timedelta(minutes=30)).isoformat(
        timespec="milliseconds"
    )
    review = subprocess.run(command + ["--draft"], capture_output=True, text=True, check=True)
    if competing:
        assert not review.stdout
        assert "competing decision-log event" in review.stderr
    else:
        assert json.loads(review.stdout)["rules"]


@pytest.mark.parametrize(
    "origin",
    [
        "http://ha.example",
        " https://ha.example",
        "https://user@ha.example",
        "https://ha.example?",
        "https://ha.example/path",
        "https://ha.example:99999",
    ],
)
def test_invalid_origin_never_connects(run_export, tmp_path, monkeypatch, origin):
    run, calls = run_export
    monkeypatch.setenv("HASS_URL", origin)
    with pytest.raises(SystemExit, match="1"):
        run([], {})
    assert not calls
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("failure", ["redirect", "full", "wrong-target", "missing-baseline"])
def test_failed_export_leaves_no_files(run_export, tmp_path, capsys, failure):
    run, calls = run_export
    rows = [] if failure == "missing-baseline" else [[snapshot(START, 200)]]
    events = [decision(START)]
    if failure == "full":
        events *= export.EVENT_LIMIT
    if failure == "wrong-target":
        events[0]["target"] = "light.other"
    with pytest.raises(SystemExit, match="1"):
        run(rows, envelope(events), status=302 if failure == "redirect" else 200)
    result = capsys.readouterr()
    assert not result.out
    assert "test-token" not in result.err
    assert len(calls) == (2 if failure == "missing-baseline" else 3)
    assert not list(tmp_path.iterdir())


def test_export_still_validates_raw_main_baseline(run_export, tmp_path, capsys):
    run, calls = run_export
    rows = [snapshot(START - timedelta(microseconds=1), {"nested": True}), snapshot(START, 1)]
    with pytest.raises(SystemExit, match="1"):
        run([rows], envelope([]))
    assert "Malformed Recorder brightness" in capsys.readouterr().err
    assert len(calls) == 1
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("edge", ["start", "end"])
def test_boundary_dimming_cannot_complete_third_day(run_export, capsys, edge):
    run, _ = run_export
    rows = [snapshot(START, 200)]
    events = []
    if edge == "start":
        first = START + timedelta(minutes=1)
    else:
        first = NOW.replace(microsecond=123000) - timedelta(days=2, minutes=1)
    for day in range(3):
        at = first + timedelta(days=day)
        rows.extend([snapshot(at, 100), snapshot(at + timedelta(seconds=30), 200)])
        events.append(decision(at))
    run([rows], envelope(events))
    command = shlex.split(capsys.readouterr().out)
    review = subprocess.run(command + ["--draft"], capture_output=True, text=True, check=True)
    assert not review.stdout
    assert "outside complete capture window" in review.stderr


def test_margin_override_can_still_veto_reviewable_dimming(run_export, capsys):
    run, _ = run_export
    rows = [snapshot(START, 200)]
    events = [decision(START + timedelta(minutes=15))]
    for day in range(3):
        at = START + timedelta(days=day, minutes=35)
        rows.extend([snapshot(at, 100), snapshot(at + timedelta(seconds=30), 200)])
        events.append(decision(at))
    run([rows], envelope(events))
    command = shlex.split(capsys.readouterr().out)
    review = subprocess.run(command + ["--draft"], capture_output=True, text=True, check=True)
    assert not review.stdout
    assert "multiple overrides in one session" in review.stderr
