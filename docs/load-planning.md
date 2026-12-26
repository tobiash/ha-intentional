# Offline whole-home load planning

Run from the repository root with Python 3.11 or later.

```sh
python tools/load_planning.py examples/load-planning/solar-and-tariffs.json
python tools/load_planning.py examples/load-planning/competing-deadlines.json
```

The first example schedules an EV charger, dishwasher and water heater. It
projects EUR 4.988500 in import costs for the baseline and EUR 2.999000 for
the optimized schedule. The second example reports a shared power conflict
between two loads with the same deadline. The tool reads a local file and
returns an advisory result. Entity IDs are labels for the equipment you model
and can be copied from Home Assistant.

## Input

The JSON object requires `start` (an ISO 8601 timestamp with an explicit UTC
offset such as `+01:00` or `Z`), `slot_minutes` (an integer from 1 to 60), `currency` (a three-letter
uppercase code), `slots` and `loads`. Slots are consecutive, equal intervals
of elapsed time. The output shows each slot's start in UTC.

| Slot field | Meaning |
| --- | --- |
| `import_rate` | Currency per kWh, as a decimal string with up to three whole digits and six fractional digits. Negative prices are supported. |
| `fixed_w` | Forecast gross demand in watts excluding the listed loads. |
| `solar_w` | Forecast solar generation in watts. |
| `limit_w` | Maximum combined gross demand in watts, before subtracting solar. |
| `quiet` | Boolean. Loads marked noisy are excluded from this slot. |

| Load field | Meaning |
| --- | --- |
| `entity_id` | Unique lowercase Home Assistant-style ID such as `switch.water_heater`. |
| `power_w` | Constant demand while running, in watts. |
| `duration` | Number of whole slots the load must run. |
| `earliest` | First allowed slot index, inclusive and zero-based. |
| `deadline` | End of the allowed window, exclusive. Use the slot count for the end of the horizon. |
| `contiguous` | Boolean. Set true when the run must be uninterrupted. |
| `noisy` | Boolean. Set true to observe quiet slots. |

Watts are integers from 0 to 100,000, with a minimum of 1 for
`power_w` and `limit_w`. All fields are required. The file limit is 64 KiB,
with 1–48 slots and 1–8 loads.

## Results and limits

The baseline is the first feasible schedule when considering loads in input
order and earlier slot indices first. The plan minimizes whole-home import
cost, breaking ties in the same order. Both must deliver every load's full
duration while respecting the windows, quiet slots and shared gross power
limit. Grid import is gross demand less forecast solar, floored at zero.
Import cost excludes export payments, fixed charges and demand charges. The
optimizer compares exact costs before rounding the displayed cost and energy
to six decimal places.

Inputs represent constant slot-average forecasts and user-specified limits.
The model does not cover startup surges, device safety requirements, batteries
or variable load power. The CLI has no Home Assistant connection, device
control or automation output.

For one interruptible load, the planner selects the eligible slots with the
lowest incremental cost directly. The general search is bounded to 250,000
placement attempts. Exit code 0 returns a proven
optimum. Exit code 2 reports invalid input, infeasibility or search exhaustion
on stderr. Infeasibility identifies a fixed-demand violation, a load with no
individual placement or a joint conflict. Search exhaustion leaves optimality
unproven. Fewer loads, a shorter horizon or narrower windows reduce the search.
