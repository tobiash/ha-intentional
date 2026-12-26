#!/usr/bin/env python3
"""Compute an offline advisory load schedule from a local JSON file."""

import argparse
import json
import re
import sys
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from itertools import combinations
from pathlib import Path

MAX_SLOTS = 48
MAX_LOADS = 8
MAX_STEPS = 250_000
MAX_BYTES = 64 * 1024
MICRO = 1_000_000
CLOCK_TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}"
    r"(?::[0-9]{2}(?:\.[0-9]{1,6})?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])"
)
# Match Home Assistant's slug grammar and maximum state entity ID length offline.
ENTITY_ID = re.compile(r"(?!.+__)(?!_)[\da-z_]+(?<!_)\.(?!_)[\da-z_]+(?<!_)")
MAX_ENTITY_ID_LENGTH = 255


class PlanningError(ValueError):
    """Invalid input, infeasibility, or exhausted search budget."""


@dataclass(frozen=True)
class Slot:
    import_rate: int
    fixed_w: int
    solar_w: int
    limit_w: int
    quiet: bool


@dataclass(frozen=True)
class Load:
    entity_id: str
    power_w: int
    duration: int
    earliest: int
    deadline: int
    contiguous: bool
    noisy: bool


@dataclass(frozen=True)
class Problem:
    start: datetime
    minutes: int
    currency: str
    slots: tuple[Slot, ...]
    loads: tuple[Load, ...]


def record(value, fields, label):
    if not isinstance(value, dict) or set(value) != set(fields.split()):
        raise PlanningError(f"{label} must have exactly these fields: {fields}")
    return value


def integer(value, low, high, label):
    if type(value) is not int or not low <= value <= high:
        raise PlanningError(f"{label} must be an integer from {low} to {high}")
    return value


def boolean(value, label):
    if type(value) is not bool:
        raise PlanningError(f"{label} must be true or false")
    return value


def array(value, limit, label):
    if not isinstance(value, list) or not 1 <= len(value) <= limit:
        raise PlanningError(f"{label} must contain 1 to {limit} entries")
    return value


def parse_problem(value):
    data = record(value, "start slot_minutes currency slots loads", "input")
    minutes = integer(data["slot_minutes"], 1, 60, "slot_minutes")
    slot_data = array(data["slots"], MAX_SLOTS, "slots")
    try:
        timestamp = data["start"]
        if not isinstance(timestamp, str) or not CLOCK_TIMESTAMP.fullmatch(timestamp):
            raise ValueError
        start = datetime.fromisoformat(timestamp)
        start = start.astimezone(UTC)
        start + timedelta(minutes=len(slot_data) * minutes)
    except (TypeError, ValueError, OverflowError) as exc:
        raise PlanningError(
            "start must be an ISO 8601 timestamp with a UTC offset and room for the horizon"
        ) from exc
    currency = data["currency"]
    if not isinstance(currency, str) or not re.fullmatch(r"[A-Z]{3}", currency):
        raise PlanningError("currency must be a three-letter uppercase code")

    slots = []
    for index, item in enumerate(slot_data):
        label = f"slots[{index}]"
        item = record(item, "import_rate fixed_w solar_w limit_w quiet", label)
        rate = item["import_rate"]
        if not isinstance(rate, str) or not re.fullmatch(r"-?\d{1,3}(\.\d{1,6})?", rate, re.ASCII):
            raise PlanningError(
                f"{label}.import_rate must be a decimal string with up to 6 decimals"
            )
        slots.append(
            Slot(
                int(Decimal(rate) * MICRO),
                integer(item["fixed_w"], 0, 100_000, f"{label}.fixed_w"),
                integer(item["solar_w"], 0, 100_000, f"{label}.solar_w"),
                integer(item["limit_w"], 1, 100_000, f"{label}.limit_w"),
                boolean(item["quiet"], f"{label}.quiet"),
            )
        )

    loads = []
    seen = set()
    for index, item in enumerate(array(data["loads"], MAX_LOADS, "loads")):
        label = f"loads[{index}]"
        item = record(item, "entity_id power_w duration earliest deadline contiguous noisy", label)
        entity_id = item["entity_id"]
        if (
            not isinstance(entity_id, str)
            or len(entity_id) > MAX_ENTITY_ID_LENGTH
            or not ENTITY_ID.fullmatch(entity_id)
        ):
            raise PlanningError(f"{label}.entity_id must be a Home Assistant entity ID")
        if entity_id in seen:
            raise PlanningError(f"duplicate entity_id {entity_id}")
        seen.add(entity_id)
        earliest = integer(item["earliest"], 0, len(slots) - 1, f"{label}.earliest")
        loads.append(
            Load(
                entity_id,
                integer(item["power_w"], 1, 100_000, f"{label}.power_w"),
                integer(item["duration"], 1, len(slots), f"{label}.duration"),
                earliest,
                integer(item["deadline"], earliest + 1, len(slots), f"{label}.deadline"),
                boolean(item["contiguous"], f"{label}.contiguous"),
                boolean(item["noisy"], f"{label}.noisy"),
            )
        )
    return Problem(start, minutes, currency, tuple(slots), tuple(loads))


def eligible_slots(load, slots):
    return [
        index
        for index in range(load.earliest, load.deadline)
        if (not load.noisy or not slots[index].quiet)
        and slots[index].fixed_w + load.power_w <= slots[index].limit_w
    ]


def placements(load, slots):
    eligible = eligible_slots(load, slots)
    if not load.contiguous:
        return combinations(eligible, load.duration)
    return (
        tuple(eligible[start : start + load.duration])
        for start in range(len(eligible) - load.duration + 1)
        if eligible[start + load.duration - 1] - eligible[start] == load.duration - 1
    )


def optimize(problem):
    """Return first feasible and minimum-cost schedules in input-load order."""
    slots, loads = problem.slots, problem.loads
    demand = [slot.fixed_w for slot in slots]
    for index, slot in enumerate(slots):
        if slot.fixed_w > slot.limit_w:
            raise PlanningError(f"infeasible: fixed demand exceeds the power limit in slot {index}")
    for load in loads:
        if next(placements(load, slots), None) is None:
            mode = "consecutive " if load.contiguous else ""
            raise PlanningError(
                f"infeasible: {load.entity_id} needs {load.duration} {mode}slots within "
                f"[{load.earliest}, {load.deadline}) after quiet and power restrictions"
            )

    def slot_cost(index, watts):
        slot = slots[index]
        return max(0, watts - slot.solar_w) * slot.import_rate

    if len(loads) == 1 and not loads[0].contiguous:
        load = loads[0]
        eligible = eligible_slots(load, slots)

        def marginal_cost(index):
            return slot_cost(index, demand[index] + load.power_w) - slot_cost(index, demand[index])

        # Each chosen slot contributes independently. Stable sorting preserves tie order.
        cheapest = sorted(eligible, key=marginal_cost)[: load.duration]
        return (tuple(eligible[: load.duration]),), (tuple(sorted(cheapest)),)

    steps = 0
    chosen = []
    baseline = best = None
    best_cost = None

    def search(depth, cost):
        nonlocal steps, baseline, best, best_cost
        if depth == len(loads):
            if baseline is None:
                baseline = tuple(chosen)
            if best_cost is None or cost < best_cost:
                best_cost, best = cost, tuple(chosen)
            return
        load = loads[depth]
        for indices in placements(load, slots):
            steps += 1
            if steps > MAX_STEPS:
                detail = (
                    "a feasible schedule exists but optimality is unproven"
                    if baseline is not None
                    else "feasibility is unconfirmed"
                )
                raise PlanningError(f"search limit reached ({MAX_STEPS:,} attempts); {detail}")
            if any(demand[i] + load.power_w > slots[i].limit_w for i in indices):
                continue
            delta = 0
            for index in indices:
                delta += slot_cost(index, demand[index] + load.power_w) - slot_cost(
                    index, demand[index]
                )
                demand[index] += load.power_w
            chosen.append(indices)
            search(depth + 1, cost + delta)
            chosen.pop()
            for index in indices:
                demand[index] -= load.power_w

    search(0, sum(slot_cost(i, watts) for i, watts in enumerate(demand)))
    if baseline is None:
        raise PlanningError(
            "infeasible: loads fit individually but cannot share the available slots "
            "under the combined power limits"
        )
    return baseline, best


def projection(problem, schedule):
    demand = [slot.fixed_w for slot in problem.slots]
    for load, indices in zip(problem.loads, schedule, strict=True):
        for index in indices:
            demand[index] += load.power_w
    imported = [
        max(0, watts - slot.solar_w) for watts, slot in zip(demand, problem.slots, strict=True)
    ]
    cost = sum(
        watts * slot.import_rate for watts, slot in zip(imported, problem.slots, strict=True)
    )
    cost = Decimal(cost * problem.minutes) / (60_000 * MICRO)
    return {
        "projected_import_kwh": format(Decimal(sum(imported) * problem.minutes) / 60_000, ".6f"),
        "projected_energy_cost": format(cost, ".6f"),
        "load_slots": {
            load.entity_id: indices for load, indices in zip(problem.loads, schedule, strict=True)
        },
        "total_demand_w": demand,
        "grid_import_w": imported,
    }


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise PlanningError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="local planning JSON file")
    args = parser.parse_args(argv)
    try:
        with args.input.open("rb") as source:
            raw = source.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise PlanningError(f"input exceeds {MAX_BYTES} bytes")
        problem = parse_problem(json.loads(raw, object_pairs_hook=unique_object))
        baseline, plan = optimize(problem)
    except (OSError, ValueError, RecursionError) as exc:
        print(f"load planning: {exc}", file=sys.stderr)
        return 2

    result = {
        "status": "optimal",
        "currency": problem.currency,
        "slot_minutes": problem.minutes,
        "slot_starts_utc": [
            (problem.start + timedelta(minutes=problem.minutes * index)).isoformat()
            for index in range(len(problem.slots))
        ],
        "assumptions": [
            "Offline advisory projection using supplied forecasts and constant slot-average power.",
            "Limits apply to gross demand before solar. Only imported energy is priced.",
            "Baseline is the first feasible schedule in input order with earlier slot indices first.",
        ],
        "baseline": projection(problem, baseline),
        "plan": projection(problem, plan),
    }
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
