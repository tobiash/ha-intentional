# Offline semantic lighting roles

From the repository root with Intentional's Python environment active:

```sh
PYTHONPATH=src:. python -m tools.semantic_roles preview \
  examples/semantic-roles/inventory.json examples/semantic-roles/plan.json \
  --previous examples/semantic-roles/previous.json

PYTHONPATH=src:. python -m tools.semantic_roles compile \
  examples/semantic-roles/inventory.json examples/semantic-roles/plan.json
```

Preview prints resolved role membership and, with a previous export, a change audit.
Compile prints ordinary Intentional YAML for review. Both commands validate the
plan and verify the YAML with Intentional's rule loader and offline simulation.
If a resolved member lacks a required capability, preview still prints membership
and the available audit with a `blocking_error` and exits with status 1. Compile
exits with status 1 and emits no YAML.

The simulation checks occupied and dim, vacant, the lux boundary, unavailable
daylight, and reactivation. The rule withdraws its contribution when the condition
ceases to hold. The result is a standalone proposal. Review rule IDs and interactions
with existing rules before adopting it.

## Private inventory format

Prepare a local JSON file using the example as a template. Include only relevant,
enabled entities. The tool reads local files and writes to standard output or
standard error. Keep your inventory and generated output private because they may
reveal room names and entity IDs.

- `version` is the integer `1`. Each input file is limited to 1 MB.
- `lights` contains one row per `light.*` entity. Supply its effective HA area ID
  (entity area override, otherwise the device area, or `null`), effective label
  IDs for this export, and a boolean `brightness` capability. Use a consistent
  label convention across exports. Include `kelvin: [min, max]` only when
  the light supports tunable white with a known inclusive range.
- Optional `identity` is an opaque stable identifier unique to the logical light
  endpoint. Preserve it across entity renames and change it when the endpoint
  is replaced. Use a private local token and omit serial numbers and raw registry
  data. Identity is optional when unavailable, including for virtual lights.
- `occupancy` lists `binary_sensor.*` entities whose `on` state means occupied.
  `daylight_lux` lists `sensor.*` entities reporting numeric state in lux.
  Omit credentials, state history, and unrelated entities.

## Plan and audit

Name each role explicitly. A role matches its exact `area` and every listed
`labels` entry. Remove intentional exceptions with `exclude_entities` or
`exclude_identities`. Prefer stable identities when the exclusion should
survive an entity rename. Exclusions must match candidates in the current export.
Set `count` to the exact expected membership. Missing members, excess members,
duplicate identities, and overlaps between roles fail validation. Every member
of the situation's role must support the requested brightness and kelvin setting.

The plan defines one situation with one role, occupancy sensor, lux sensor,
exclusive `below_lux` threshold, `brightness_pct`, and `color_temp_k`. Preview
applies the same selectors to both exports. It associates a rename by stable
identity and reports replacement when an entity ID is reused with a different
known identity. A changed name and identity appears as an addition and removal.
The audit relies on trustworthy identity tokens. Reusing an old token for a new
endpoint can conceal a replacement. An identity added or lost under the same entity ID is flagged separately.
Preview also reports brightness and kelvin capability changes within role
membership. Review the audit before compiling against a refreshed export.
