import json
import random
from itertools import product
from pathlib import Path

import pytest

from tools import load_planning as planner

EXAMPLES = Path(__file__).resolve().parents[1] / "examples" / "load-planning"


def brute_force(problem):
    """Enumerate binary on/off matrices independently of placement generation."""
    slot_count = len(problem.slots)
    feasible = []
    for bits in product((False, True), repeat=slot_count * len(problem.loads)):
        schedule = tuple(
            tuple(i for i in range(slot_count) if bits[j * slot_count + i])
            for j in range(len(problem.loads))
        )
        for load, indices in zip(problem.loads, schedule, strict=True):
            if (
                len(indices) != load.duration
                or any(not load.earliest <= i < load.deadline for i in indices)
                or any(load.noisy and problem.slots[i].quiet for i in indices)
                or (load.contiguous and indices[-1] - indices[0] + 1 != load.duration)
            ):
                break
        else:
            cost = 0
            for i, slot in enumerate(problem.slots):
                demand = slot.fixed_w + sum(
                    load.power_w
                    for load, indices in zip(problem.loads, schedule, strict=True)
                    if i in indices
                )
                if demand > slot.limit_w:
                    break
                cost += max(0, demand - slot.solar_w) * slot.import_rate
            else:
                feasible.append((cost, schedule))
    if feasible:
        return min(schedule for _, schedule in feasible), min(feasible)[1]
    return None


@pytest.mark.parametrize("seed", range(32))
def test_exact_against_binary_enumeration(seed):
    rng = random.Random(seed)
    slots = tuple(
        planner.Slot(
            rng.randrange(-2, 4), rng.randrange(3), rng.randrange(5), 5, rng.choice([True, False])
        )
        for _ in range(4)
    )
    loads = tuple(
        planner.Load(
            f"switch.load{i}",
            rng.randrange(1, 4),
            rng.randrange(1, 3),
            rng.randrange(2),
            rng.randrange(2, 5),
            rng.choice([True, False]),
            rng.choice([True, False]),
        )
        for i in range(2)
    )
    problem = planner.Problem(None, 30, "EUR", slots, loads)
    expected = brute_force(problem)
    if expected is None:
        with pytest.raises(planner.PlanningError, match="infeasible"):
            planner.optimize(problem)
    else:
        assert planner.optimize(problem) == expected


def test_cli_example_is_deterministic(capsys):
    argv = [str(EXAMPLES / "solar-and-tariffs.json")]
    assert planner.main(argv) == 0
    output = capsys.readouterr().out
    assert planner.main(argv) == 0
    assert capsys.readouterr().out == output
    result = json.loads(output)
    assert result["baseline"]["projected_energy_cost"] == "4.988500"
    assert result["plan"]["projected_energy_cost"] == "2.999000"
    assert result["slot_starts_utc"][0] == "2026-03-14T05:00:00+00:00"


def test_competing_deadlines(capsys):
    assert planner.main([str(EXAMPLES / "competing-deadlines.json")]) == 2
    output = capsys.readouterr()
    assert "cannot share" in output.err
    assert not output.out


def test_search_limit_does_not_publish_incumbent(monkeypatch, capsys):
    monkeypatch.setattr(planner, "MAX_STEPS", 3)
    assert planner.main([str(EXAMPLES / "solar-and-tariffs.json")]) == 2
    output = capsys.readouterr()
    assert "search limit reached" in output.err
    assert not output.out


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("start", "2026-03-14T06:00:00", "UTC offset"),
        ("slot_minutes", True, "integer"),
        ("slots", [{}] * 49, "1 to 48"),
        ("loads", [{}] * 9, "1 to 8"),
    ],
)
def test_input_bounds(field, value, message):
    data = json.loads((EXAMPLES / "solar-and-tariffs.json").read_text())
    data[field] = value
    with pytest.raises(planner.PlanningError, match=message):
        planner.parse_problem(data)


def test_fixed_demand_limit_applies_before_solar():
    data = json.loads((EXAMPLES / "solar-and-tariffs.json").read_text())
    data["slots"][0].update(solar_w=10_000, fixed_w=4001)
    with pytest.raises(planner.PlanningError, match="fixed demand exceeds"):
        planner.optimize(planner.parse_problem(data))


@pytest.mark.parametrize("suffix", ["+00:60", "-12:99", "+24:00", "+01:00:30", "+0100"])
def test_rejects_invalid_clock_offsets(suffix):
    data = json.loads((EXAMPLES / "solar-and-tariffs.json").read_text())
    data["start"] = "2026-03-14T06:00:00" + suffix
    with pytest.raises(planner.PlanningError, match="UTC offset"):
        planner.parse_problem(data)


@pytest.mark.parametrize(
    "entity_id",
    ["switch._a", "switch.a_", "_switch.a", "swi__tch.a", "switch.a__b", "switch." + "a" * 249],
)
def test_rejects_invalid_ha_entity_ids(entity_id):
    data = json.loads((EXAMPLES / "solar-and-tariffs.json").read_text())
    data["loads"][0]["entity_id"] = entity_id
    with pytest.raises(planner.PlanningError, match="Home Assistant entity ID"):
        planner.parse_problem(data)


@pytest.mark.parametrize("length", [192, 248])
def test_accepts_long_ha_entity_ids(length):
    data = json.loads((EXAMPLES / "solar-and-tariffs.json").read_text())
    entity_id = "switch." + "a" * length
    data["loads"][0]["entity_id"] = entity_id
    assert planner.parse_problem(data).loads[0].entity_id == entity_id


def test_single_interruptible_load_handles_large_combinations(monkeypatch):
    data = json.loads((EXAMPLES / "solar-and-tariffs.json").read_text())
    slot = data["slots"][0]
    data["slots"] = (
        [dict(slot, import_rate="0.30")] * 16
        + [dict(slot, import_rate="-0.10")] * 16
        + [dict(slot, import_rate="0.00")] * 16
    )
    data["loads"] = [dict(data["loads"][0], duration=24, deadline=48)]
    monkeypatch.setattr(planner, "MAX_STEPS", 0)
    baseline, plan = planner.optimize(planner.parse_problem(data))
    assert baseline == (tuple(range(24)),)
    assert plan == (tuple(range(16, 40)),)
