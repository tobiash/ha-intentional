"""Shared offline entity ID checks and CLI entry points."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from tools import (
    desktop_author,
    household_lighting,
    load_planning,
    migration_shadow,
    scenario_checks,
)
from tools.entity_ids import valid_entity_id

ROOT = Path(__file__).resolve().parents[1]
TOOLS = (
    "desktop_author",
    "household_lighting",
    "load_planning",
    "migration_shadow",
    "preference_learning",
    "replay_capture",
    "scenario_checks",
    "semantic_roles",
)


ID_CASES = [
    ("1light.2_room", True),
    ("١light.٢_room", True),
    ("light.café", False),
    ("light.room²", False),
    ("Light.room", False),
    ("light.", False),
    (".room", False),
    ("light.room.state", False),
    ("light-room", False),
    ("_light.room", False),
    ("light_.room", False),
    ("li__ght.room", False),
    ("light._room", False),
    ("light.room_", False),
    ("light.ro__om", False),
    ("light.room\n", False),
    ("light." + "a" * 249, True),
    ("light." + "a" * 250, False),
]


@pytest.mark.parametrize(("entity", "expected"), ID_CASES)
def test_shared_syntax(entity, expected):
    assert valid_entity_id(entity) is expected


@pytest.mark.parametrize(("entity", "expected"), ID_CASES)
def test_installed_ha_differential(entity, expected):
    core = pytest.importorskip("homeassistant.core")
    if len(entity) > 255 or entity.endswith("\n"):
        assert core.valid_entity_id(entity)
    else:
        assert core.valid_entity_id(entity) is expected


def test_tool_specific_limits():
    assert not valid_entity_id(None)
    assert not valid_entity_id("light.٢", ascii_only=True)
    assert not valid_entity_id("switch.room", domains=("light",))
    for maximum in (80, 100):
        assert valid_entity_id("light." + "a" * maximum, max_object_length=maximum)
        assert not valid_entity_id("light." + "a" * (maximum + 1), max_object_length=maximum)


@pytest.mark.parametrize(("entity", "accepted"), [("light.1_room", True), ("light.room__2", False)])
def test_cross_tool_validation(entity, accepted, tmp_path):
    allowlist = tmp_path / "allowlist.json"
    allowlist.write_text(json.dumps({entity: ["Room"]}), encoding="utf-8")
    problem = json.loads(
        (ROOT / "examples/load-planning/solar-and-tariffs.json").read_text(encoding="utf-8")
    )
    problem["loads"][0]["entity_id"] = entity
    assert migration_shadow.entity_id(entity) is accepted
    assert scenario_checks.valid_state_key(f"{entity}.state") is accepted
    if accepted:
        desktop_author.load_allowlist(allowlist)
        household_lighting.entity(entity, "light", "light entity")
        load_planning.parse_problem(problem)
    else:
        with pytest.raises(desktop_author.InputError):
            desktop_author.load_allowlist(allowlist)
        with pytest.raises(household_lighting.CheckInputError):
            household_lighting.entity(entity, "light", "light entity")
        with pytest.raises(load_planning.PlanningError):
            load_planning.parse_problem(problem)


@pytest.mark.parametrize("tool", TOOLS)
@pytest.mark.parametrize("module", [False, True], ids=["script", "module"])
@pytest.mark.parametrize("block_ha", [False, True], ids=["normal", "no-ha"])
def test_cli_entry_points(tool, module, block_ha, tmp_path):
    paths = [str(ROOT / "src")]
    if block_ha:
        # Fail on attempts to import HA even when running from its virtualenv.
        (tmp_path / "sitecustomize.py").write_text(
            "import sys\n"
            "class BlockHA:\n"
            "    def find_spec(self, fullname, *args):\n"
            "        if fullname.split('.')[0] == 'homeassistant':\n"
            "            raise ModuleNotFoundError(fullname, name=fullname)\n"
            "sys.meta_path.insert(0, BlockHA())\n",
            encoding="utf-8",
        )
        paths.insert(0, str(tmp_path))
    paths.extend(
        path
        for path in os.environ.get("PYTHONPATH", "").split(os.pathsep)
        if path and Path(path).resolve() != ROOT
    )
    args = ["-m", f"tools.{tool}"] if module else [f"tools/{tool}.py"]
    result = subprocess.run(
        [sys.executable, *args, "--help"],
        cwd=ROOT,
        env={**os.environ, "PYTHONPATH": os.pathsep.join(paths)},
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert "usage:" in result.stdout
