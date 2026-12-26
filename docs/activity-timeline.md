# Device activity

Home Assistant administrators can open **All device activity** in Intentional’s
**Devices** view, or open **Activity** inside a target’s details. Filter by time
range and exact entity ID. Leave the entity ID blank to include all targets.
Use **Update activity** to apply filters or fetch a fresh snapshot.

The timeline shows recorded changes in primary control, manual overrides,
and service and withdrawal outcomes. A historical rule ID identifies the
primary cause recorded at the time. Where the log lacks that attribution,
the timeline shows the cause as unknown. An accepted service call confirms
Home Assistant accepted the request. Check the Devices view for live state.

Each result shows up to 500 matches from the newest 1,024 retained events
across all targets. An empty result means no retained events matched your
filters. See [Target decision history](decision-log.md) for what the recorder
captures, retention and optional local persistence. Protect entity and rule
identifiers when sharing screenshots.
