# Browse devices

Open **Browse devices** from the Intentional Rules overview. Search by device
name, entity name or ID, or area. Entities associated with an Intentional
target are grouped by their Home Assistant device when registry data is
available. Standalone targets appear under their entity names.

Expand a target to see Home Assistant's live state alongside Intentional's
last reported state, desired fields, and plan check. If the entity is missing
from Home Assistant's live states, the live state is marked unavailable. The view shows field providers, modifiers, manual
overrides, and reported timers. It also lists rules that can affect the target
while waiting, disabled, or paused. Open a rule to inspect it and use
**Back to devices** to return to the same search and target.

Coverage comes from the current Intentional world snapshot and the published
rule document. Targets for dynamic selectors appear when Intentional reports
their resolved entities. Match status and remaining times reflect the last
world snapshot. The view can open Home Assistant's entity details.
