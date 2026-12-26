import json
from pathlib import Path

import pytest

from intentional.yaml_loader import load_rules_from_string
from tools.semantic_roles import main, membership_changes

EXAMPLE = Path(__file__).resolve().parents[1] / "examples" / "semantic-roles"


def test_preview_audits_rename_and_compile_verifies_rule(capsys):
    inventory = EXAMPLE / "inventory.json"
    plan = EXAMPLE / "plan.json"
    assert (
        main(["preview", str(inventory), str(plan), "--previous", str(EXAMPLE / "previous.json")])
        == 0
    )
    report = json.loads(capsys.readouterr().out)
    assert report == {
        "roles": {"task_lighting": ["light.desk"]},
        "changes": {
            "task_lighting": [
                {"kind": "renamed", "before": "light.old_desk", "after": "light.desk"},
            ]
        },
    }

    assert main(["compile", str(inventory), str(plan)]) == 0
    rules = load_rules_from_string(capsys.readouterr().out)
    assert [rule.id for rule in rules] == ["office_task_lighting-desk"]
    assert rules[0].set == {"state": "on", "brightness_pct": 65, "color_temp_k": 3500}


@pytest.mark.parametrize(
    ("case", "message"),
    [
        ("overlap", "assigned to both"),
        ("too_many", "ambiguous members"),
        ("too_few", "missing members"),
        ("unsupported", "cannot satisfy"),
        ("out_of_range", "cannot satisfy"),
        ("duplicate_identity", "ambiguous stable identity"),
        ("stale_exclusion", "exclusions that do not match"),
        ("missing_sensor", "situation sensors are missing"),
    ],
)
def test_invalid_assignment_emits_no_yaml(case, message, tmp_path, capsys):
    inventory = json.loads((EXAMPLE / "inventory.json").read_text())
    plan = json.loads((EXAMPLE / "plan.json").read_text())
    role = plan["roles"]["task_lighting"]
    if case == "overlap":
        plan["roles"]["second"] = dict(role)
    elif case == "too_many":
        del role["exclude_identities"]
    elif case == "too_few":
        role["count"] = 2
    elif case == "unsupported":
        del inventory["lights"][0]["kelvin"]
    elif case == "out_of_range":
        plan["situation"]["color_temp_k"] = 5500
    elif case == "duplicate_identity":
        inventory["lights"][1]["identity"] = inventory["lights"][0]["identity"]
    elif case == "stale_exclusion":
        role["exclude_identities"] = ["stale"]
    elif case == "missing_sensor":
        inventory["daylight_lux"] = []
    inventory_path = tmp_path / "inventory.json"
    inventory_path.write_text(json.dumps(inventory))
    plan_path = tmp_path / "plan.json"
    plan_path.write_text(json.dumps(plan))
    assert main(["compile", str(inventory_path), str(plan_path)]) == 1
    output = capsys.readouterr()
    assert output.out == ""
    assert message in output.err


def test_audit_distinguishes_reused_entity_id_and_stable_rename():
    before = {"light.desk": {"identity": "a"}}
    assert membership_changes(before, {"light.desk": {"identity": "b"}}) == [
        {"kind": "replaced", "entity": "light.desk"},
    ]
    assert membership_changes(
        before, {"light.desk": {"identity": "b"}, "light.new_desk": {"identity": "a"}}
    ) == [
        {"kind": "added", "entity": "light.desk"},
        {"kind": "renamed", "before": "light.desk", "after": "light.new_desk"},
    ]
    assert membership_changes(before, {"light.desk": {}}) == [
        {"kind": "identity_changed", "entity": "light.desk"},
    ]


def test_compile_fails_if_simulation_disagrees(monkeypatch, capsys):
    async def simulate_empty(engine, timeline):
        return [{"index": index, "resolved_targets": []} for index, _ in enumerate(timeline)]

    monkeypatch.setattr("tools.semantic_roles.simulate_timeline", simulate_empty)
    assert main(["compile", str(EXAMPLE / "inventory.json"), str(EXAMPLE / "plan.json")]) == 1
    output = capsys.readouterr()
    assert output.out == ""
    assert "simulated desired state differs" in output.err


@pytest.mark.parametrize(
    ("original", "invalid"),
    [
        ("light.desk", "light._desk"),
        ("light.desk", "light.a__a"),
        ("binary_sensor.office_occupied", "binary_sensor.a__a"),
        ("sensor.office_illuminance", "sensor.a__a"),
        ("binary_sensor.office_occupied", "binary_sensor._occupied"),
        ("sensor.office_illuminance", "sensor.lux_"),
    ],
)
def test_rejects_non_ha_entity_ids(original, invalid, tmp_path, capsys):
    inventory = tmp_path / "inventory.json"
    inventory.write_text((EXAMPLE / "inventory.json").read_text().replace(original, invalid))
    plan = tmp_path / "plan.json"
    plan.write_text((EXAMPLE / "plan.json").read_text().replace(original, invalid))
    assert main(["compile", str(inventory), str(plan)]) == 1
    output = capsys.readouterr()
    assert output.out == ""
    assert "invalid" in output.err


def test_capability_loss_is_visible_in_blocked_preview(tmp_path, capsys):
    previous = EXAMPLE / "inventory.json"
    inventory = json.loads(previous.read_text())
    del inventory["lights"][0]["kelvin"]
    current = tmp_path / "inventory.json"
    current.write_text(json.dumps(inventory))
    plan = EXAMPLE / "plan.json"

    assert main(["preview", str(current), str(plan), "--previous", str(previous)]) == 1
    report = json.loads(capsys.readouterr().out)
    assert report["roles"] == {"task_lighting": ["light.desk"]}
    assert report["changes"] == {
        "task_lighting": [
            {"kind": "capabilities_changed", "entity": "light.desk", "fields": ["kelvin"]},
        ]
    }
    assert "light.desk cannot satisfy" in report["blocking_error"]

    assert main(["compile", str(current), str(plan)]) == 1
    output = capsys.readouterr()
    assert output.out == ""
    assert "light.desk cannot satisfy" in output.err
