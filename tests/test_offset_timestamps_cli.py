"""Exercise the timestamp contract at the offline command boundaries."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

DST_START = "2026-10-25T02:55:00+02:00"
DST_END = "2026-10-25T02:05:00+01:00"


def invoke(tool, *args, direct=False):
    entry = [f"tools/{tool}.py"] if direct else ["-m", f"tools.{tool}"]
    return subprocess.run(
        [sys.executable, *entry, *map(str, args)], capture_output=True, text=True, check=False
    )


def write_json(path, data):
    path.write_text(json.dumps(data))
    return path


def capture_args(history, start=DST_START, end=DST_END):
    return [
        "--history",
        history,
        "--entity",
        "light.test",
        "--start",
        start,
        "--end",
        end,
        "--timezone",
        "Europe/Berlin",
    ]


@pytest.mark.parametrize("direct", [False, True])
@pytest.mark.parametrize(
    ("start", "end", "utc_start", "utc_update", "local_clocks"),
    [
        (
            DST_START,
            DST_END,
            "2026-10-25T00:55:00",
            "2026-10-25T01:00:00",
            ["02:55", "02:00", "02:05"],
        ),
        (
            "2026-03-29T01:55:00+01:00",
            "2026-03-29T03:05:00+02:00",
            "2026-03-29T00:55:00",
            "2026-03-29T01:00:00",
            ["01:55", "03:00", "03:05"],
        ),
    ],
    ids=["fall-back", "spring-forward"],
)
def test_recorder_precision_across_dst(
    tmp_path, direct, start, end, utc_start, utc_update, local_clocks
):
    history = write_json(
        tmp_path / "history.json",
        [
            [
                {
                    "entity_id": "light.test",
                    "state": "off",
                    "last_changed": f"{utc_start}+00:00",
                },
                {
                    "entity_id": "light.test",
                    "state": "on",
                    "last_updated": f"{utc_update}.123456Z",
                },
            ]
        ],
    )
    result = invoke("replay_capture", *capture_args(history, start, end), direct=direct)
    assert result.returncode == 0, result.stderr
    timeline = json.loads(result.stdout)["timeline"]
    assert [step["advance_ms"] for step in timeline] == [0, 300123, 299877]
    assert [step["time_of_day"] for step in timeline] == local_clocks
    saved = write_json(tmp_path / "timeline.json", {"timeline": timeline})
    events = write_json(tmp_path / "events.json", [])
    result = invoke(
        "preference_learning",
        "--capture",
        f"{utc_start}Z",
        saved,
        "--events",
        events,
        "--target",
        "light.test",
        "--timezone",
        "Europe/Berlin",
        direct=direct,
    )
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize(
    "start",
    [
        "2026-01-15T20:55:00+00:60",
        "0001-01-01T00:00:00+00:01",
        "9999-12-31T23:59:59-00:01",
        "2026-01-15T20:55:00.0000001Z",
    ],
)
def test_invalid_instants_are_rejected_across_commands(tmp_path, start):
    history = write_json(tmp_path / "history.json", [])
    diff = Path("tools/replay_diff_examples")
    household = json.loads(Path("examples/household-lighting.json").read_text())
    household["now"] = start
    load = json.loads(Path("examples/load-planning/solar-and-tariffs.json").read_text())
    load["start"] = start
    commands = {
        "replay_capture": capture_args(history, start),
        "replay_diff": [
            diff / "capture.json",
            diff / "baseline.yaml",
            diff / "candidate.yaml",
            "--start",
            start,
        ],
        "preference_learning": [
            "--capture",
            start,
            history,
            "--events",
            history,
            "--target",
            "light.test",
            "--timezone",
            "UTC",
        ],
        "household_lighting": [write_json(tmp_path / "household.json", household)],
        "load_planning": [write_json(tmp_path / "load.json", load)],
    }
    for tool, args in commands.items():
        result = invoke(tool, *args, direct=tool != "replay_diff")
        assert result.returncode != 0, tool
        assert not result.stdout, tool
        assert "offset" in result.stderr, (tool, result.stderr)
        assert start not in result.stderr
        assert "Traceback" not in result.stderr


@pytest.mark.parametrize(
    ("start", "diagnostic"),
    [
        ("2026-01-15T20:55:00.001001Z", "milliseconds"),
        ("9999-12-31T23:59:59.999Z", "outside the supported date range"),
    ],
)
def test_replay_diff_rejects_unrepresentable_clocks(start, diagnostic):
    diff = Path("tools/replay_diff_examples")
    result = invoke(
        "replay_diff",
        diff / "capture.json",
        diff / "baseline.yaml",
        diff / "candidate.yaml",
        "--start",
        start,
        direct=True,
    )
    assert result.returncode == 2
    assert diagnostic in result.stderr
    assert "Traceback" not in result.stderr


def test_recorder_invalid_row_offset_is_rejected(tmp_path):
    timestamp = "2026-10-25T00:55:00+00:60"
    history = write_json(
        tmp_path / "history.json",
        [
            [
                {"entity_id": "light.test", "state": "on", "last_updated": timestamp},
            ]
        ],
    )
    result = invoke("replay_capture", *capture_args(history))
    assert result.returncode == 1
    assert "offset" in result.stderr
    assert timestamp not in result.stderr
    assert "Traceback" not in result.stderr


def test_capture_accepts_last_utc_microsecond_for_local_history(tmp_path):
    history = write_json(tmp_path / "history.json", [])
    result = invoke(
        "replay_capture",
        "--history",
        history,
        "--entity",
        "light.test",
        "--allow-missing",
        "--start",
        "9999-12-31T23:59:59.998999Z",
        "--end",
        "9999-12-31T23:59:59.999999Z",
        "--timezone",
        "UTC",
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["timeline"][-1]["advance_ms"] == 1


def test_preference_learning_rejects_overflow_without_local_clock(tmp_path):
    timeline = write_json(
        tmp_path / "timeline.json",
        {
            "timeline": [
                {"advance_ms": 0, "actual": {}},
                {"advance_ms": 1, "actual": {}},
            ]
        },
    )
    events = write_json(tmp_path / "events.json", [])
    result = invoke(
        "preference_learning",
        "--capture",
        "9999-12-31T23:59:59.999Z",
        timeline,
        "--events",
        events,
        "--target",
        "light.test",
        "--timezone",
        "UTC",
    )
    assert result.returncode == 2
    assert "timestamps" in result.stderr
    assert "Traceback" not in result.stderr


@pytest.mark.parametrize(
    "zone",
    [
        "/private/zone-marker",
        "../private/zone-marker",
        "Europe/../zone-marker",
        "Missing/zone-marker",
    ],
)
def test_preference_learning_hides_invalid_timezone(zone):
    result = invoke(
        "preference_learning",
        "--capture",
        "2026-01-15T20:55:00Z",
        "timeline.json",
        "--events",
        "events.json",
        "--target",
        "light.test",
        "--timezone",
        zone,
        direct=True,
    )
    assert result.returncode == 2
    assert not result.stdout
    assert result.stderr == "Select a valid installed IANA timezone.\n"
