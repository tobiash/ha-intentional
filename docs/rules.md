# Rule Format Reference

Intentional stores authored rules in Home Assistant storage. YAML is the
authoring, import, export, API, and Configure-panel format. On first setup, the
integration imports existing YAML files from the configured rule directory if no
stored rule document exists yet.

Rule documents are limited to 1,000,000 UTF-8 bytes and may define at most 256
retention profiles and 256 time windows. These limits apply consistently to
parser, API validation, and storage writes. Existing Rule, scene, and Target
mappings retain PyYAML's historical last-value behavior for duplicate keys. New
`retention_profiles` and `time_windows` declarations reject duplicate blocks,
names, and nested fields instead of silently changing a reference's meaning.

## Diagnostics

The **Rules** tab puts exceptions first. Waiting and disabled groups start
collapsed. Search by the short title, original description, rule ID or device
to reveal matches. Short titles are display labels derived from the friendly
device name, description or rule ID. They leave the stored rule unchanged.
Use **Filters** to narrow the results. A rule shows the reported device state and
the expected result. For groups, expand the matching devices to see the full
list. **Technical details** includes the original request, resolved values,
field providers, recent decisions and source YAML.

Choose **Edit rule** to adjust supported conditions and device settings.
Use the search button beside an entity ID to find it by name, ID, area or
type. The picker searches all current Home Assistant states and shows up to
24 matches at a time. You can also enter an ID directly.

In multi-target rules, switches and selectors with the same settings share a
control. Expand the group to see the individual entities or edit one as an
exception. Groups stay separate while editing even if their values become
identical. Reopening a saved rule groups the current settings again.

**Advanced** holds timing, metadata and additional controls. Complex rules
open in YAML so guided edits cannot drop unsupported fields.
**Simulation and history** includes the rollback workflow.

**Review changes** validates the draft and runs an isolated preview.
Check the projected device changes or open **Compare YAML** to inspect the
source. **Apply changes** saves the reviewed draft using the loaded generation.
Editing the draft requires another review. A conflict with another writer
leaves the local draft intact.

Document validation reports warning-only findings for likely composition mistakes, including
same-field shadowing, equal-precedence recency ties, conflicting light color groups, off-state
brightness/color combinations, unconditional suppression, and duplicate modifiers. Each such
warning includes `certainty` (`definite` or `possible`), a machine-readable `basis`, and authored
Rule IDs. These findings do not reject otherwise valid documents.

Runtime diagnostics retain no raw persistent history. Each config entry keeps at most 256
redacted Service-plan attempt records and one hour of bounded churn counters. Target explain
projections include recent attempts; the admin diagnostics endpoint also exposes attempts,
Rule shadowing durations, five-minute/hour churn totals, and high-churn Targets.

`POST /api/intentional/preview` accepts an optional ascending `horizons_ms` list with at most 32
values, each from 0 through 86400000. Horizon phases are reconciliation-aware and contain only
active Rule phases, proposed Service plans, and Effects. Preview uses an isolated in-memory
snapshot and never mutates the live engine or calls Home Assistant services.

Rule YAML describes reconciliation rules:

```text
while -> intent
```

`while:` describes the situation where a durable desired state should exist. `intent:` describes that desired state. `hold:` can retain an already-active intent after the original situation changes. `effect:` describes explicit side effects and is not treated as desired state.

## YAML Document Shapes

The stored YAML document may be a plain list of rules:

```yaml
- id: office-light
  while:
    binary_sensor.office_occupancy: on
  intent:
    light.office:
      state: on
      brightness_pct: 70
```

Or a document with reusable scenes:

```yaml
scenes:
  focus:
    intent:
      light.office:
        state: on
        brightness_pct: 80
        color_temp_k: 4000

rules:
  - id: focus-mode
    while:
      input_boolean.focus_mode: on
    intent:
      include: scene.focus
```

Documents may also define target defaults. Defaults are low-priority baseline
intents used when no stronger rule or manual override is active for a target:

```yaml
targets:
  light.living_room:
    default:
      state: off

rules:
  - id: living-room-presence
    while:
      binary_sensor.living_room_presence: on
    intent:
      light.living_room:
        state: on
        brightness_pct: 70
```

Invalid new config is rejected and the previous active config remains running.

## Rule Fields

```yaml
- id: office-after-hours
  enabled: true
  labels: [office, light]
  notes: Optional private authoring notes
  authority: automation
  confidence: 0.6
  reason: Office occupied outside working hours
  while:
    binary_sensor.office_occupancy: on
    schedule.office_working_hours:
      is: off
  after: 2s
  hold:
    after: 190s
  intent:
    light.office:
      state: on
      brightness_pct: 40
      color_temp_k: 2700
      apply:
        transition:
          assert: 3s
          change: 5s
          withdraw: 7s
  effect:
    service: notify.mobile_app_phone
    data:
      message: Office occupied
```

| Field | Required | Default | Notes |
| --- | --- | --- | --- |
| `id` | yes | none | Unique authored rule ID. |
| `enabled` | no | `true` | Rule switches persist this field. |
| `labels` | no | `[]` | Metadata for humans and agents. |
| `group` | no | `""` | Related rule/mode group, such as `living-room-lighting`. |
| `profile` | no | `""` | Behavior profile, such as `pass-through`, `settled`, or `occupied-session`. |
| `notes` | no | `""` | Authoring notes. |
| `authority` | no | `automation` | `sensor`, `automation`, or `user`. |
| `confidence` | no | `1.0` | Tiebreaker within an authority tier. |
| `reason` | no | `""` | Human-readable explanation surfaced in status. |
| `while` | no | always active | Structured situation that starts or keeps the rule active. |
| `after` | no | `0s` | Dwell time before the rule first activates. |
| `hold` | no | none | Retention policy after `while` stops matching. |
| `observe` | no | always active | Lower-level spelling for `while`; kept for existing rules. |
| `intent` | no | none | Durable desired target state. |
| `effect` | no | none | Side-effect service call. |

Authority order is `sensor < automation < user`. Within the same authority tier, higher confidence wins, then newer intents win.

## Situations

Scalar values imply `is`:

```yaml
while:
  binary_sensor.office_occupancy: on
```

Multiple mapping entries imply `all`:

```yaml
while:
  binary_sensor.office_occupancy: on
  sensor.office_illuminance:
    lt: 50
```

Supported comparison operators:

- `is`
- `is_not`
- `lt`
- `lte`
- `gt`
- `gte`
- `in`
- `not_in`
- `contains`
- `exists`

Explicit boolean composition:

```yaml
while:
  any:
    - binary_sensor.office_motion: on
    - binary_sensor.office_presence: on
```

```yaml
while:
  not:
    input_boolean.guest_mode: on
```

```yaml
while:
  none:
    - input_boolean.sleep_mode: on
    - input_boolean.vacation_mode: on
```

### Dwell And Maturity

Use top-level `after` when a situation must remain true before the rule activates:

```yaml
- id: settled-office
  while:
    binary_sensor.office_occupancy: on
  after: 5m
  intent:
    light.office:
      state: on
      brightness_pct: 70
```

The lower-level `observe.for` spelling is also accepted:

```yaml
observe:
  binary_sensor.hallway_motion: on
  for: 2m
```

`for` can also read a numeric helper:

```yaml
observe:
  binary_sensor.office_occupancy: on
  for:
    entity: input_number.office_on_delay
    unit: s
    default: 2m
```

Supported units are `ms`, `s`, `m`, and `h`.

### Hold

Use `hold` when an already-active rule should not immediately withdraw after
its original situation changes.

```yaml
- id: living-room-evening-occupied
  while:
    binary_sensor.living_room_presence: on
    schedule.living_room_evening: on
  hold:
    while:
      binary_sensor.living_room_presence: on
    after: 5m
  intent:
    light.living_room:
      state: on
      brightness_pct: 70
```

This means:

- Start while presence and the evening schedule are both true.
- If the schedule turns off while presence remains true, keep the intent active.
- Once presence turns off too, keep it for another `5m`, then withdraw.

`hold.after` and `hold.after_when_stops` are equivalent. Target-level `linger` is
the lower-level spelling for `hold.after`.

`hold.after` may instead be a dynamic policy. The duration is selected once,
when timed retention begins, and is then frozen through clock changes, Rule
reloads, and restarts:

```yaml
hold:
  after:
    tiers:
      - active_for: 0s
        duration: 30s
      - active_for: 30m
        duration: 10m
    adjustments:
      - from: "22:00"
        until: "06:00"
        add: 5m
    max: 15m
```

The selected tier is the greatest `active_for` threshold not exceeding the
Rule activation lifetime. That lifetime begins when its Intent first activates
and includes time retained by `hold.while` or `hold.until`. Adjustments use the
integration-supplied local `HH:MM`; the first matching window applies, with
`from` inclusive and `until` exclusive. Overnight windows are supported and an
equal `from`/`until` matches the full day. The frozen duration is
`max(0, min(base + add, max))`; zero withdraws immediately.

Activation lifetime uses a persisted wall-clock timestamp so it spans Home
Assistant restarts. If the wall clock moves backward, elapsed lifetime is
clamped to zero while the original activation timestamp is retained; elapsed
time starts increasing again only after the clock catches up.

The first tier must start at `0s`, thresholds must strictly increase,
durations must be nonnegative, and `max` must be positive. `tiers`,
`adjustments`, and `max` are all required exact keys; no other keys are
accepted. `tiers` and `adjustments` each allow at most 64 entries. An empty
`adjustments: []` is valid. All duration values, including zero, must be YAML
strings such as `0s`, `30m`, or `-5m` (`add` alone may be signed); clock values
must be quoted strict `"HH:MM"` strings. Dynamic
`hold.after`, like scalar `hold.after`, cannot be combined with target
`linger`.

Use `hold.until` when release should wait for a stable off/absence condition:

```yaml
- id: living-room-dark-minimum
  group: living-room-lighting
  profile: stable-presence
  while:
    binary_sensor.living_room_presence: on
    sensor.living_room_light:
      lt: 100
  hold:
    until:
      binary_sensor.living_room_presence: off
      for: 15m
  intent:
    light.living_room:
      state: on
      brightness_pct: 40
```

This means: once active, keep the intent until living-room presence has been
continuously `off` for `15m`. Short false-off dropouts do not start withdrawal.

`hold.until.for` currently accepts static durations. Entity-backed durations are
reserved for a later release.

### Common Presence Profiles

Profiles are metadata, not behavior by themselves. They make rule lists,
diagnostics, and agent workflows easier to understand.

Pass-through: quick dim light, quick release after absence is stable.

```yaml
- id: hallway-pass-through
  group: hallway-lighting
  profile: pass-through
  while:
    binary_sensor.hallway_motion: on
  hold:
    until:
      binary_sensor.hallway_motion: off
      for: 30s
  intent:
    light.hallway:
      state: on
      brightness_pct: 20
```

Settled: wait for occupancy maturity, then use brighter light and a longer
absence confirmation.

```yaml
- id: living-room-settled
  group: living-room-lighting
  profile: settled
  while:
    binary_sensor.living_room_presence: on
  after: 5m
  hold:
    until:
      binary_sensor.living_room_presence: off
      for: 15m
  intent:
    light.living_room:
      state: on
      brightness_pct: 65
```

Occupied session: start in a time/mode window, then retain while occupancy
continues or until absence is stable.

```yaml
- id: living-room-evening-occupied
  group: living-room-lighting
  profile: occupied-session
  while:
    binary_sensor.living_room_presence: on
    schedule.living_room_evening: on
  hold:
    until:
      binary_sensor.living_room_presence: off
      for: 15m
  intent:
    light.living_room:
      state: on
      brightness_pct: 70
```

### Edges And Events

Use `changed` for state-change edges:

```yaml
observe:
  changed:
    binary_sensor.front_door:
      from: off
      to: on
```

Use `happened` for Home Assistant `event.*` entities:

```yaml
observe:
  happened:
    event.espnow_recv_doorbell:
      event_type: ringer
      within: 5s
```

Edge-created intents require `ttl`, because an edge does not remain true forever:

```yaml
- id: front-door-alert-light
  observe:
    changed:
      binary_sensor.front_door:
        to: on
  intent:
    light.hall:
      state: on
      brightness_pct: 100
      ttl: 30s
```

### Selectors

Selectors let a rule observe groups discovered from Home Assistant metadata:

```yaml
observe:
  select:
    mode: any
    entities:
      - domain: binary_sensor
        area: living_room
        label: motion
        state: on
```

Supported selector modes are `any`, `all`, and `none`. Each `entities` entry
accepts `domain`, `area`, `label`, and `exclude`; one additional key is the
state or attribute field to compare and defaults to `state: on` when omitted.

## Intents

An `intent:` maps target entity IDs to durable desired state:

```yaml
intent:
  light.living_room:
    state: on
    brightness_pct: 80
    color_temp_k: 2700
```

Field values can be direct values or operators:

```yaml
intent:
  light.living_room:
    brightness_pct:
      max: 40
    color_temp_k:
      value: 2700
```

Supported field operators:

- `value`: absolute value; same as writing the scalar directly.
- `min` or `floor`: lower bound.
- `max` or `cap`: upper bound.
- `offset`: additive adjustment.
- `multiply`: multiplicative adjustment.

Composition order:

1. Highest-priority `value` wins per field.
2. `max`/`cap` clamps from above.
3. `min`/`floor` clamps from below.
4. `offset` values sum.
5. `multiply` values apply once.
6. Basic device bounds are enforced where known.

## Target Lifecycle

### Target Defaults

Use document-level `targets` when Intentional should own a target's idle state:

```yaml
targets:
  light.vitrine_lampe:
    default: off
  light.leuchte_sessel_light:
    default:
      state: off
```

Target defaults are implemented as always-active `sensor` authority intents with
`confidence: 0.0`. Any normal automation or manual/user intent overrides them,
but when those stronger intents withdraw, the default is revealed and reconciled.

Use target defaults for managed targets such as room lights that should normally
be off when no presence, schedule, or mode rule wants them on. For opportunistic
targets that Intentional should only nudge temporarily, omit the default.

### Transitions

Target metadata belongs beside the target fields:

```yaml
intent:
  light.office:
    state: on
    brightness_pct: 40
    manual_override_ttl: 30m
    linger: 190s
    apply:
      transition:
        assert: 3s
        change: 5s
        withdraw: 7s
```

Supported metadata:

- `ttl`: expire the intent after a duration.
- `manual_override_ttl`: fallback duration for detected Drift and captured HA light commands. When several Rules contribute to the Target, the longest configured duration wins; omitted values use five minutes. A Target's explicit manual policy takes precedence.

### Manual control and resuming automation

Ordinary HA light `turn_on`, `turn_off`, and `toggle` commands with a direct user
context are captured for managed Targets, including members of light groups.
The requested fields become a user-authority Intent without waiting for device
feedback. Known Intentional contexts and parented automation/script calls are
excluded. Physical changes without attribution still use confirmed Drift;
turning a light off does not require its previous brightness/color to have
converged first.

Configure a Target's manual policy in a document containing `targets` and `rules`:

```yaml
targets:
  light.living_room_lamp:
    manual_override:
      resume: until_vacant
      vacancy_entity: binary_sensor.living_room_presence
      vacancy_for: 30s
      unattributed: power
rules:
  - id: living-room-presence
    while:
      binary_sensor.living_room_presence: on
    intent:
      light.living_room_lamp:
        state: on
```

- `resume: timed` (compatible default): expire after `duration: 15m`, or use
  the contributing Rules' `manual_override_ttl` fallback.
- `resume: until_vacant`: require the configured binary sensor to remain `off`
  for `vacancy_for` (default 30 seconds). Unknown/unavailable resets confirmation.
  **Manual off also waits for underlying on/brightness demand to end**, so an
  evening schedule or retained presence Intent cannot immediately relight it.
  A stuck occupied sensor keeps the override in place.
- `resume: until_resumed`: no automatic expiration.
- `resume: activation` (opt-in): ordinary manual control dismisses all currently
  active, non-important Rule contributions to this Target, including shadowed
  contributions. Each dismissal ends when that contribution becomes inactive,
  including its retention. A fresh ordinary activation can take control without
  reviving other dismissed contributions. Generated value changes are not fresh
  activations. Target defaults are never dismissed. If there are no current
  contributions to dismiss, the existing timed fallback is used.

The captured policy survives restart and rule reload. Vacancy confirmation
restarts after restart: downtime is not evidence of vacancy. Policy edits affect
new overrides. Use `intentional.clear` or **Resume rule control now** in the
Target explanation to release an override immediately.

Activation dismissals survive restart and unchanged Rule reloads. A semantic
edit to a dismissed Rule ends that Rule's dismissal. Configure Rule retention
(`hold.until` with vacancy confirmation, for example) to avoid treating presence
flicker as a new session. A restart's initial dwell does not itself end a dismissal.

#### Authority and explicit holds

Authority is ordered `sensor < automation < user < important < hold < protected`.
Ordinary manual commands use `user`. Author a short-lived indication with
`authority: important` to interrupt ordinary manual control without consuming
the manual preference. When the indication ends, that preference is visible
again, unless its own Resume policy ended meanwhile.

An explicit `intentional.fire` request with `hold: true` uses `hold` authority.
It protects requested fields from current **and future** lower-authority claims,
including lower-authority modifiers. Use `resume: timed` plus `ttl` (seconds), or
`resume: until_resumed`. For example, holding only `rgb_color` does not hold power
or brightness. `authority: protected` remains above explicit holds; explicitly
pause that Rule to stop it. These tiers are configured, not inferred at runtime.

#### Native dashboard hold controls

Opt in selected light Targets to five normal HA entities: **Hold duration**
(select), **Hold off**, **Hold current settings**, **Resume automation** (buttons),
and **Manual control status** (sensor). No custom card is required.

```yaml
targets:
  light.office:
    manual_override:
      resume: activation
      hold_controls: true
  light.living_room_lamp:
    manual_override:
      resume: activation
      hold_controls: Living room lights
  light.living_room_cabinet:
    manual_override:
      resume: activation
      hold_controls: Living room lights
rules: []  # Add your existing Rules here.
```

`hold_controls: true` creates a control scope for that Target. The same string
on multiple Targets creates **one named scope** controlling exactly those Targets,
not everything in their HA area. Controls require managed/apply light Targets.

Duration choices are 15 minutes, 30 minutes, 1, 2, or 4 hours, and Until resumed.
Choosing a duration does not start a hold or change an existing hold; pressing a
Hold button uses the selection (default: 1 hour). Pressing Hold again replaces
the hold and starts a new duration. Hold off actually requests off; it does not
merely disable Rules. Hold current settings captures each light independently,
including lights that are off; unavailable states are rejected before capture.

Holds survive restart with the original expiry. Resume removes manual preferences
and activation dismissals for the scope and reveals **current** Rule demand.
Status reports `automatic`, `manual`, `dismissed`, `held`, `held_off`, or `mixed`,
with `ends_at` and per-Target expiry, held fields, dismissed Rule IDs, and winning
authority in attributes. Protected Rules can still interrupt an explicit hold.

`unattributed` controls which unexplained state differences may become overrides:
`all` preserves existing behavior; `power` accepts power-state differences but
not brightness/color telemetry; `ignore` requires explicit commands. Choose
`power` for lights with noisy reporting. Physical dimmers without user attribution
need `all` or an explicit `intentional.fire` call. These options affect manual
detection, not device reconciliation tolerances.

`intentional.fire` also accepts `resume` to override the configured mode for one
request; `until_vacant` still requires a configured vacancy sensor. Its `ttl` is
used for timed requests. Normal light tiles need no special configuration.
- `linger`: keep the intent active for a duration after a level observation turns false.
- `transition`: HA-native transition duration for simple light changes.
- `easing`: animation easing value.
- `apply.transition.assert`: transition when the desired target is first asserted.
- `apply.transition.change`: transition when the desired value changes while active.
- `apply.transition.withdraw`: transition when the target withdraws or reveals a lower-priority state.

`ttl` and `linger` are mutually exclusive for the same target intent.

When a final activation withdraws from a safe on/off domain such as `light`, `switch`, `input_boolean`, `fan`, or `siren`, Intentional can reconcile to `state: off` using the withdraw transition. For lights, activation is based on the emitted HA service plan, so brightness-only values that call `light.turn_on` are remembered as withdrawable even when the authored rule did not explicitly set `state: on`. If another lower-priority intent remains, Intentional reconciles to that revealed state instead.

## Generated Values

Generated values periodically update a durable field while the intent remains active:

```yaml
intent:
  light.monitor_backlight:
    state: on
    brightness_pct: 35
    rgb_color:
      generate:
        kind: walk
        from:
          - [255, 120, 40]
          - [255, 70, 120]
          - [140, 70, 255]
          - [40, 170, 255]
        every:
          min: 2m
          max: 6m
        transition:
          min: 30s
          max: 75s
```

Generated values persist across restarts and avoid immediate repeats when alternatives exist. They are intended for slow ambient behavior, not fast effects.

Lifecycle persistence is rate-limited to at most once per second during continuous generated or animated changes. Each write captures the latest state at that boundary; a crash can therefore lose up to roughly one second of recent lifecycle progress, after which generation resumes from the last recoverable snapshot. Explicit shutdown and Effect durability boundaries still force a write.

Supported strategy fields:

- `kind: sample`: choose one value from `from`.
- `kind: walk`: move to a neighboring value in the `from` palette ring.
- `kind: weighted_sample`: choose from `from` using weights.
- `kind: gradient`: move halfway toward a palette color; `mode: nearest` picks the nearest palette color, `mode: random` picks a random palette color.
- `kind: noise`: generate a value from numeric bounds or an HSV color range.
- `every`: fixed duration or `{min, max}` random duration.
- `transition`: optional fixed duration or `{min, max}` random HA transition duration.

Weighted sample supports either a parallel `weights` list or inline objects:

```yaml
rgb_color:
  generate:
    kind: weighted_sample
    from:
      - value: [255, 120, 40]
        weight: 3
      - value: [140, 70, 255]
        weight: 1
    every: 5m
```

Noise can generate RGB colors from HSV-style ranges:

```yaml
rgb_color:
  generate:
    kind: noise
    hue: { min: 200, max: 320 }
    saturation: { min: 55, max: 90 }
    value: { min: 45, max: 85 }
    every: 3m
    transition: 45s
```

Noise can also generate numeric fields:

```yaml
brightness_pct:
  generate:
    kind: noise
    min: 25
    max: 45
    step: 5
    every: 10m
```

## Effects

Effects are service calls, not desired state:

```yaml
- id: doorbell-message
  observe:
    happened:
      event.espnow_recv_doorbell:
        event_type: ringer
        within: 5s
  effect:
    service: telegram_bot.send_message
    data:
      message: Doorbell
```

Effects are durably enqueued once per observation activation and delivered to Home Assistant at least once. Delivery uses a blocking service call and is acknowledged after Home Assistant accepts it. Failed calls retry with bounded exponential backoff, and unacknowledged Effects resume after restart. Once queued, the rendered payload survives Rule deactivation, deletion, and definition changes.

At-least-once delivery permits duplicates. In particular, Home Assistant may accept a call immediately before Intentional crashes or fails to persist its acknowledgement; the restored outbox then retries that Effect. Effect service handlers should be idempotent when duplicates would be harmful.

The durable queue record is the pre-delivery crash boundary. Attempt counters are coalesced with the forced post-delivery acknowledgement rather than forced before every call: a crash before acceptance replays the queued Effect, while a crash after acceptance but before acknowledgement may duplicate it. This avoids a second Store write for successful delivery of an already-durable Effect without weakening the at-least-once obligation.

## Templates

Jinja templates are allowed in scalar values under `intent` and `effect.data`:

```yaml
intent:
  light.office:
    brightness_pct: "{{ states('input_number.office_brightness') | int }}"
```

```yaml
effect:
  service: notify.mobile_app_phone
  data:
    message: "Door opened at {{ now().strftime('%H:%M') }}"
```

Use literal entity IDs in `states('sensor.example')` and
`state_attr('sensor.example', 'attribute')` so Intentional can subscribe to those
entities when it loads the document. Dynamically assembled IDs only have state
available if the entity is already tracked. In Home Assistant, `now()` returns
the current date and time in the configured time zone.

Templates are not supported in target names, field names, operator names, or service names.

## Scenes

Scenes are reusable intent bundles:

```yaml
scenes:
  bedtime:
    intent:
      light.bedroom:
        state: on
        brightness_pct: 15
      fan.bedroom:
        state: on

rules:
  - id: bedtime-helper
    observe:
      input_boolean.bedtime: on
    intent:
      include: scene.bedtime
```

## Manual Overrides

Intentional tracks manual overrides in two ways:

- `intentional.fire` emits a `user` authority intent with a TTL.
- State drift on an actively managed target is captured as a `user` authority intent.

Example service call:

```yaml
action: intentional.fire
data:
  target: light.living_room
  state: on
  brightness_pct: 80
  color_temp_k: 2700
  ttl: 7200
```

Clear overrides with the service or HA buttons:

```yaml
action: intentional.clear
data:
  target: light.living_room
```

Omit `target` to clear all manual overrides.

`intentional.fire` accepts the same supported target fields as rule target
payloads: `state`, `brightness_pct`, `brightness`, `color_temp_k`,
`color_temp_mired`, `rgb_color`, `rgbw_color`, `rgbww_color`, `hs_color`,
`xy_color`, `effect`, `flash`, `volume_level`, `is_volume_muted`, `tone`,
`source`, `sound_mode`, `media_action`, `media_content_id`,
`media_content_type`, `enqueue`, `announce`, `extra`, `shuffle`, `repeat`,
`seek_position`, `group_members`, `position`, `tilt_position`, `percentage`,
`hvac_mode`, `temperature`, `target_temp_low`, `target_temp_high`,
`preset_mode`, `fan_mode`, `direction`, `oscillating`, `value`, `option`,
`cycle`, `humidity`, `swing_mode`, `swing_horizontal_mode`,
`code`, `message`, `name`, `title`, `data`, `service`, `service_data`,
`media_player_entity_id`, `cache`, `language`, `options`, `browser_id`,
`user_id`, `path`, `action_text`, `action`, `parse_mode`,
`disable_notification`, `disable_web_page_preview`, `keyboard`,
`inline_keyboard`, `message_tag`, `chat_id`, `todo_action`, `item`, `rename`,
`status`, `due_date`, `due_datetime`, `description`, `variables`,
`skip_condition`, `datetime`, `date`, `time`, `timestamp`, `duration`, `mode`,
`operation_mode`, `away_mode`, `fan_speed`, `command`, `params`,
`cleaning_area_id`, `activity`, `device`, `num_repeats`, `delay_secs`,
`hold_secs`, `camera_action`, `filename`, `media_player`, `format`, `lookback`,
`update_action`, `version`, `backup`, `mac`, `dev_id`, `host_name`,
`location_name`, `gps`, `gps_accuracy`, `battery`, `reverse`, and
`update_entity`.

Light `color_temp_mired` remains supported as an authoring unit and is converted
to `color_temp_kelvin` for Home Assistant service calls. Prefer `color_temp_k`
for new rules. Climate `aux_heat` is no longer supported because Home Assistant
removed its service; use `preset_mode` only if your climate entity exposes an
appropriate preset. Intentional does not guess a replacement preset.

For example, a dashboard button can force TV settings without creating a YAML
rule:

```yaml
action: intentional.fire
data:
  target: media_player.tv
  state: on
  source: HDMI 2
  volume_level: 0.35
  ttl: 1800
```

## Supported Target Fields

Intentional can plan service calls for common HA domains, including:

- `light`, `switch`, `input_boolean`
- `media_player`, `cover`, `fan`, `climate`, `humidifier`, `water_heater`
- `vacuum`, `lawn_mower`, `remote`, `camera`
- `number`, `input_number`, `counter`, `select`, `input_select`, `text`, `input_text`, `input_datetime`
- `lock`, `alarm_control_panel`, `valve`, `siren`
- `button`, `input_button`, `scene`, `script`, `automation`, `timer`, `update`
- `notify`, `telegram_bot`, `browser_mod`, `tts`, `persistent_notification`, `logbook`, `system_log`, `mqtt`, `rest_command`

For lights, `color_temp_k` is sent to HA as `color_temp_kelvin`; `color_temp_mired` is sent as `color_temp`. HA devices that clamp to nearby achievable Kelvin values are treated as matching within tolerance.

Use `effect:` for action-like operations that should not be treated as durable state. Durable `intent:` rejects action-only patterns such as `state: toggle` for reconciliation targets.

## Duration Shorthand

Duration fields accept:

- `500ms`
- `1.5s`
- `5m`
- `2h`
- `1h30m15s`

An integer is interpreted as milliseconds.
## Target Safety Policies

The optional document-level `targets` mapping declares how Reconciliation may control each Target. Omitting a declaration preserves existing behavior. Safety-sensitive domains (`lock`, `alarm_control_panel`, `cover`, `valve`, and `climate`) produce a preflight warning when undeclared, but legacy Rules remain valid.

```yaml
targets:
  lock.front_door:
    ownership: managed
    allowed_fields: [state]
    forbidden_automatic_states: [unlocked]
    unavailable: skip
    max_retries: 2
    user_authority:
      fields: [state]
      states: [unlocked]
```

`ownership` is `managed`, `opportunistic`, or `observe_only`. Managed Targets participate in dispatch, Drift promotion, and withdrawal. Opportunistic Targets may receive Service plans but are neither withdrawn nor promoted from Drift. Observe-only Targets never receive Service plans.

`allowed_fields` is an allowlist for resolved fields. `forbidden_automatic_states` blocks the listed `state` values unless their winning provider has `user` Authority. `user_authority.fields` and `user_authority.states` impose the same Authority requirement selectively. Target dispatch defaults to `unavailable: skip`, which prevents calls while a Target reports `unknown` or `unavailable`; `allow` explicitly preserves legacy dispatch. Observed entities retain their last known state and attributes through those availability states, while explicit `unknown` and `unavailable` observations still match the raw availability. `max_retries` limits retries after the initial failed Service plan (`0` disables retries).

Policy denials are reported as `service_denied_target_policy` Reconciliation events and are included in Target explanations, previews, and simulation steps.
## Semantic Observations

Purpose-specific observations select entities by Home Assistant metadata, never
by entity names. The fixed purposes are `motion`, `occupancy`, `door`, `window`,
`moisture`, `temperature`, and `illuminance`:

```yaml
while:
  motion:
    detected: {area: office, behavior: any, for: 2s}
```

Selectors accept registry IDs in `area`, `device`, and `entity`, plus
`behavior: any|all|none` and `exclude`. Binary purposes use a fixed vocabulary:
motion `detected`/`clear`, occupancy `occupied`/`clear`, door `open`/`closed`,
window `open`/`closed`, and moisture `wet`/`dry`. Numeric purposes use `above`, `below`,
`is`, `is_not`, `lt`, `lte`, `gt`, or `gte`; use a mapping with `value` when
also supplying filters: `temperature: {above: {value: 21, area: office}}`.

Set `changed: true` on a matching binary observation for a false-to-true edge.
It consumes the same one-cycle `.changed` pulse as expression observations.
Each semantic clause is an independent selector group, so two clauses do not
pool their members. Semantic observations are also accepted by `hold.while`
and `hold.until`. Unavailable members remain selected but never match.
Semantic purpose clauses must be top-level in those locations. They cannot be
nested inside ordinary `any`, `all`, `none`, or `not`; use the purpose clause's
`behavior` field to aggregate selected members.

Membership uses domain and effective device class: registry override, registry
original device class, then the state's `device_class` attribute. State-only
entities participate when that metadata is sufficient.
## Field Ownership And Withdrawal

An intent field can pair its desired value with a withdrawal policy:

```yaml
intent:
  light.desk:
    state: {value: on, withdraw: off}
    brightness_pct: {value: 70, withdraw: adopt}
```

`withdraw: adopt` restores the actual normalized value observed when the field
first became owned. Omit `withdraw` (or use `null`) for no explicit field
withdrawal. A lower-authority provider is revealed instead of withdrawing, and
modifier-only fields do not establish ownership.

## Hysteresis

Use opposite enter and exit thresholds to avoid chatter. Top-level `after`
still controls entry dwell; `hold` begins only after the exit threshold fires.

```yaml
while:
  sensor.room_temperature:
    enter: {gte: 25}
    exit: {lt: 22}
after: 2m
```

Latch and dwell state survive restart when the Rule fingerprint is unchanged.

## Shadow Dispatch

Declare `dispatch: shadow` under a document Target policy to compute and expose
would-apply/would-withdraw plans without calling Home Assistant services or
creating applied-plan, Drift, or Manual override state. Changing it to
`dispatch: apply` resumes normal reconciliation.
## Reusable Retention And Time Windows

Documents can define `retention_profiles` and strict `HH:MM` `time_windows`. Rules reference them with `hold: {use: NAME}` and `time_window: {in: NAME}` or `{not_in: NAME}`. Local `hold.while`, `hold.until`, and `hold.after` fields replace the corresponding profile field wholesale. Authored references remain in storage; the expanded effective Rule determines its fingerprint.

Windows include `from`, exclude `until`, support overnight ranges, and match all day when endpoints are equal. Dynamic hold adjustments accept inline `{from, until, add}` or named `{window, add}` forms.

Semantic `power` uses the same numeric operators as temperature and illuminance. It selects only `sensor` entities whose effective Home Assistant device class is exactly `power`, comparing raw native state units. Energy, apparent/reactive power, and power-factor sensors do not match.
> **YAML compatibility:** Existing Rule, scene, and Target mappings retain PyYAML's
> historical last-value behavior for duplicate keys. New `retention_profiles` and
> `time_windows` declarations are stricter: duplicate declaration blocks, names, or
> fields are rejected so authoring references cannot silently change meaning.
