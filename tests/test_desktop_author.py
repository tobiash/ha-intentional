import json

import pytest

from intentional.yaml_loader import load_rules_from_string
from tools.desktop_author import main


@pytest.fixture
def allowlist(tmp_path):
    path = tmp_path / "allowlist.json"
    path.write_text(
        json.dumps(
            {"light.office": ["office", "Büro"], "binary_sensor.motion": ["motion", "Bewegung"]}
        )
    )
    return path


@pytest.mark.parametrize(
    ("command", "condition", "desired"),
    [
        ("Turn office on when motion is on.", "on", {"state": "on"}),
        ("turn light.office off when motion is off", "off", {"state": "off"}),
        ("set office to 35% when motion is on", "on", {"state": "on", "brightness_pct": 35}),
        ("Schalte Büro aus, wenn Bewegung an ist.", "on", {"state": "off"}),
        (
            "Dimme Büro auf 35 %, wenn Bewegung aus ist.",
            "off",
            {"state": "on", "brightness_pct": 35},
        ),
    ],
)
def test_local_preview(allowlist, capsys, command, condition, desired):
    assert main(["--allowlist", str(allowlist), "--request", command]) == 0
    result = json.loads(capsys.readouterr().out)
    opposite = "off" if condition == "on" else "on"
    assert result["simulation"] == [
        {"sensor_state": opposite, "desired": {}},
        {"sensor_state": condition, "desired": {"light.office": desired}},
        {"sensor_state": opposite, "desired": {}},
    ]


def test_exchange_and_exclusive_output(allowlist, tmp_path, capsys):
    args = ["--allowlist", str(allowlist)]
    assert main([*args, "--export"]) == 0
    packet = json.loads(capsys.readouterr().out)
    assert packet["schema"]["properties"]["light"]["enum"] == ["light.office"]
    assert "Büro" not in json.dumps(packet, ensure_ascii=False)
    assert packet["schema"]["additionalProperties"] is False
    proposal = tmp_path / "proposal.json"
    proposal.write_text(
        '{"light":"light.office","sensor":"binary_sensor.motion","condition":"on","state":"off"}'
    )
    draft = tmp_path / "draft.yaml"
    command = [*args, "--import-proposal", str(proposal), "--output", str(draft)]
    assert main(command) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["simulation"][1]["desired"] == {"light.office": {"state": "off"}}
    assert draft.read_text() == result["draft_yaml"]
    assert main(command) == 2
    assert draft.read_text() == result["draft_yaml"]


@pytest.mark.parametrize(
    "change",
    [
        {"light": "light.private_secret"},
        {"light": "lock.front_door"},
        {"sensor": "binary_sensor.private_secret"},
        {"sensor": "{{ private_secret }}"},
        {"effect": "shell_command.private_secret"},
        {"state": {"template": "private_secret"}},
        {"brightness_pct": True},
        {"brightness_pct": 20.0},
        {"brightness_pct": 0},
        {"brightness_pct": 101},
        {"state": "off", "brightness_pct": 25},
    ],
)
def test_rejects_proposals(allowlist, tmp_path, capsys, change):
    proposal = tmp_path / "proposal.json"
    data = {
        "light": "light.office",
        "sensor": "binary_sensor.motion",
        "condition": "on",
        "state": "on",
    }
    proposal.write_text(json.dumps(data | change))
    draft = tmp_path / "draft.yaml"
    assert (
        main(
            [
                "--allowlist",
                str(allowlist),
                "--import-proposal",
                str(proposal),
                "--output",
                str(draft),
            ]
        )
        == 2
    )
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "private_secret" not in captured.err
    assert not draft.exists()


@pytest.mark.parametrize("raw", ['{"state":"on","state":"off"}', "state: on", '{"state": NaN}'])
def test_rejects_non_strict_json(allowlist, tmp_path, capsys, raw):
    proposal = tmp_path / "proposal.json"
    proposal.write_text(raw)
    assert main(["--allowlist", str(allowlist), "--import-proposal", str(proposal)]) == 2
    assert capsys.readouterr().out == ""


@pytest.mark.parametrize("name", ["office", "unknown", "{{ private_secret }}"])
def test_rejects_ambiguous_or_unknown_names(allowlist, capsys, name):
    entries = json.loads(allowlist.read_text())
    entries["light.office_two"] = ["OFFICE"]
    allowlist.write_text(json.dumps(entries))
    assert (
        main(["--allowlist", str(allowlist), "--request", f"turn {name} on when motion is on"]) == 2
    )
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "private_secret" not in captured.err


@pytest.mark.parametrize("entity", ["light._office", "light.office_", "binary_sensor.front__door"])
def test_rejects_invalid_ha_entity_ids(allowlist, capsys, entity):
    entries = json.loads(allowlist.read_text())
    entries[entity] = []
    allowlist.write_text(json.dumps(entries))
    assert main(["--allowlist", str(allowlist), "--export"]) == 2
    assert "entity IDs" in capsys.readouterr().err


def test_distinct_rules_for_same_light_can_be_combined(allowlist, capsys):
    entries = json.loads(allowlist.read_text())
    entries["binary_sensor.front_door"] = ["door"]
    allowlist.write_text(json.dumps(entries))
    requests = [
        "turn office on when motion is on",
        "turn office on when door is on",
        "turn office on when motion is off",
        "turn office off when motion is on",
        "set office to 35% when motion is on",
        "set office to 40% when motion is on",
    ]
    drafts = []
    for command in [*requests, requests[0]]:
        assert main(["--allowlist", str(allowlist), "--request", command]) == 0
        drafts.append(json.loads(capsys.readouterr().out)["draft_yaml"])

    assert drafts[0] == drafts[-1]
    assert len(load_rules_from_string("".join(drafts[:-1]))) == len(requests)
