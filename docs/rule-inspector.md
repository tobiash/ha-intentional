# Inspect published rules

Open **Inspect rules** from the Intentional overview. Search by rule ID or entity
ID and use **Show** to focus on dependencies, overlaps, modifiers, or references.

- Dependencies connect literal inputs to authored rules and durable targets.
  Selector membership can change. Runtime targets reflect the latest world snapshot for the same document generation.
- Definite and possible findings come from document validation. Definite describes
  a static finding, while observed shadowing reports a field provider and losing
  writers from the live snapshot. An observed overlap can be intentional.
- Caps, floors, offsets, and multipliers appear as modifiers. Validation can also
  flag duplicate or incompatible modifiers.
- **State not visible** means the entity ID is absent from the panel's HA state
  snapshot. Permissions and entity lifecycle can affect visibility.

Inspection uses published YAML. Validation checks a bounded set of pairs and
warnings. Template dependencies cover literal references that the engine extracts.
