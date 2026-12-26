# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.19.0] - 2026-12-26

### Home Assistant

- Open **Create rule** from the overview and choose a guided starter recipe with current entity choices and keyboard access. (#20, #32)
- Inspect supported issues and review suggested repairs on demand. Draft previews resolve selectors against current entities for administrators and cover a bounded horizon. (#18, #22)
- Administrators can request timed on, off, or brightness adjustments for a managed light from the dashboard card. Rule authority and configured limits still apply. (#19)
- The panel refreshes on Home Assistant WebSocket updates and retries interrupted subscriptions. Chromium regressions run in CI, with more stable browser fixtures and modular panel sources bundled into the shipped panel. (#21, #23, #26, #27)

### Optional desktop utilities

Run these independently from a repository checkout. Review generated drafts before applying them. AI exchange is opt-in and manual.

- Author lighting drafts in English or German, optionally exchange JSON with an AI tool, and try the offline capture, author, compare, and assert workflow. Desktop tools share stricter entity ID and origin checks and validate timestamps consistently. (#12, #24, #25, #28)
- Compile semantic lighting roles with capability checks, preview household lighting preferences and activity modes, or model energy loads against tariffs, deadlines and power limits. The household and energy planners produce advisory results. (#13–#15)
- Shadow supported Home Assistant migration proposals against local history. Regenerate older proposals so current trigger checks apply. The comparison covers supported inputs over the captured window. (#17)
- Export bounded evidence for one light using authenticated Recorder and decision-log reads. Replay diffs can omit Alert annotation text. (#29, #30)
- Plan Recorder captures from local rules and recover snapshots recorded exactly at the capture start. Review dynamic dependencies and supply any extra capture inputs manually. (#31, #33)

## [0.18.0] - 2026-12-26

### Home Assistant panel

- Browse devices by name, entity or area and compare live state with Intentional's desired values, field providers and overrides. (#1)
- Build visual what-if scenarios to simulate draft rules with inputs, time changes and manual control. (#2)
- Edit supported fields in complex storage rules while preserving surrounding YAML. Use the YAML editor for other changes. (#3)
- Administrators can inspect recent target decisions and filter the device activity timeline by time and entity. History is bounded and kept in memory by default. Local persistence across restarts is opt-in. (#4, #10)
- Inspect published rules for dependencies, overlaps, modifiers and entity references. (#7)
- Review draft impact against current desired state, including changed targets, possible withdrawals and existing drift. The preview has limited runtime context. (#9)

### Optional desktop tools

These tools require a repository checkout and run locally.

- Convert exported entity history into simulator replay inputs. (#5)
- Check rules against assertions over bounded scenario sequences. (#6)
- Compare baseline and candidate rules against the same captured timeline. (#8)
- Review lighting preference suggestions inferred from local exports of repeated manual adjustments. Suggestions require manual review and have no LLM requirement. (#11)

## [0.17.0] - 2026-12-22

### Changed

- The Rules tab shows shorter labels, collapses waiting and disabled rules, and restores the list position when you return from a rule. Search includes the original descriptions.
- Switches and selectors with matching settings share controls. Expand a group to edit individual exceptions. A single select condition can now use its Home Assistant options.
- Rule refreshes reuse parsed definitions and skip unchanged views. Individual target editors load when opened.

### Fixed

- Entity search now covers all current Home Assistant states, including entries past the previous 800-entity cutoff. Search by name, ID, area or type and see current values.
- The guided editor preserves quoted option values and keeps separately edited groups independent through the draft.

## [0.16.0] - 2026-12-22

### Changed

- The Rules tab shows exceptions first. Search reveals matching rules in collapsed groups. Rule details show device state, expected values, competing rules and manual control, with technical details available on demand.
- Simple light rules now have a compact editor with a keyboard-accessible brightness slider. Advanced settings, YAML, simulation and history remain available.
- Review changes runs validation and previews the effects before Apply changes. The review includes a source comparison and preserves the generation check on save.

### Fixed

- A draft under validation no longer replaces published rules in the overview. Returning to the overview with unsaved changes offers a way to resume editing.

## [0.15.2] - 2026-12-22

Includes the runtime and editor fixes from the 0.15.1 tag. The integration test
dependencies now pin the Bluetooth library used by the Home Assistant test
harnesses. This pin only applies to tests.

## [0.15.1] - 2026-12-22 (tag only)

### Fixed

- Pending Alerts now wait for fresh evidence when inputs become unknown. The deadline worker yields if an overdue deadline cannot advance.
- Effect rendering failures no longer queue partial batches. Startup initializes local time before evaluating restored Rules, preventing duplicate nighttime activations.
- A successful tick clears the automatic rollback failure streak.
- Fixed-duration retention restarts after renewed demand. Vacancy-based manual control checks availability and current Rule demand, including on reload.
- Hold current settings accepts Home Assistant color tuples and validates all scope members before dispatch.
- The editor preserves target policies when adding Rules to multi-document YAML. Combined `hold.until` and `hold.after` settings stay in YAML mode to prevent data loss.
- Templates track literal entity dependencies, read Home Assistant attributes and support `now()` in the configured time zone.

### Performance

- The tick driver shares Rule status between activity tracking and Alert observation. It skips unnecessary Alert work between observations while preserving pulse delivery.
- Compiled templates and parsed routing policies use bounded caches. Stored document preflight runs in the executor and reuses validated definitions on commit.

## [0.15.0] - 2026-11-18

### Added
- Opt-in activation-scoped manual control: dismiss current Rule contributions per Target until their retained activation ends. Fresh presence activations can take over without reviving a dismissed evening schedule. Dismissals survive unchanged reloads and restart, including restart dwell.
- Important and protected Rule Authority tiers, plus explicit hold Authority. Important indications interrupt ordinary manual preferences temporarily; explicit holds protect selected fields against future ordinary/important activations, while protected Rules still win.
- Native Hold duration, Hold off, Hold current settings, Resume automation, and Manual control status entities for opt-in light Targets or named multi-light scopes. Timed holds preserve their original expiry across restart; controls use standard HA dashboards without a custom card.
- Agent-facing policy documentation, machine-readable capabilities, dismissed-contribution explanations, and hold-aware manual recovery.

### Fixed
- Treat native and percentage brightness as mutually exclusive competing fields, so a captured native-brightness hold cannot leak a lower-priority percentage request.
- Preserve Target policies when adding an individual Rule.

## [0.14.0] - 2026-11-10

### Added
- Bundled **Intentional Automation** Lovelace card with a visual editor, compact room launcher, browser-local dialog, inline/popup content mode, English/German labels, and bounded refresh. Rule descriptions and friendly names reuse canonical Rule and Home Assistant metadata.
- Authenticated, versioned `/api/intentional/presentation` contract with intersecting area/domain/group filters, current selector membership, room-local Intent counts, shared Rule impact, lifecycle facets, per-field contributions, observed state, dispatch evidence, and manual recovery.
- Deliberate settings disclosure for Rule enablement and scoped manual recovery. Resume operates only on explicitly listed Targets; whole-Rule enablement discloses out-of-scope Targets and additional effects. Existing room controls retain their semantics.
- Rule detail deep links in the Intentional panel (`/intentional?rule=<id>`), documented card configuration, and browser regressions for mobile layout, local dialogs, stale responses, scope changes, focus, editor configuration, permissions, and action failures.

### Fixed
- Target explanations use authoritative compositor field provenance, including animation overlays, rather than reconstructing providers independently. Modifier participation, counterfactual output impact, desired state, observed agreement, and service attempts remain distinct facts.

## [0.13.4] - 2026-11-10

### Changed
- Centralize Tick runtime cycle ordering, revision fences, persistence gating, pulse acknowledgment, and failure recovery in a dedicated driver with directly testable single-cycle execution.
- Reuse the Engine's transactional unchanged-Rule result during reload rather than independently computing Rule fingerprints in the integration.

### Fixed
- Restore the tick idle signal on cancellation as well as ordinary and failed cycle exits, keeping shutdown coordination reliable.

### Tests
- Cover interrupted and stale cycles, same-entity pulse arrival during dispatch, persistence failure/retry, rollback lock safety, final shutdown checkpoints, and stable-stage throttling through the driver.

## [0.13.3] - 2026-11-09

### Fixed
- Preserve null light brightness as unknown when comparing percentage-based Service plans. A light reporting `brightness: null` after turning off no longer crashes Drift classification, and confirmed power-off changes still become Manual overrides.

## [0.13.2] - 2026-11-09

### Changed
- Compile semantic Rule fingerprints once per load instead of repeatedly serializing every Rule during lifecycle snapshots, hysteresis evaluation, and Effect activation. Reloads still recompute identities transactionally and persisted identity semantics are unchanged.
- Add a local lifecycle CPU benchmark accepting captured rules and state snapshots. A 72-Rule replay reduced evaluation plus two snapshots from 5.80 ms to 0.11 ms locally; this measures engine work, not total Home Assistant CPU.

### Tests
- Verify cached identities survive restart, invalidate on semantic edits, and remain intact after failed reloads; verify hysteresis latches survive identical reloads but not changed thresholds.

## [0.13.1] - 2026-11-09

### Fixed
- Use Home Assistant's current target-selection helper; the removed service-module compatibility export prevented 0.13.0 from starting on newer Home Assistant versions.
- Add a regression for the removed helper and extend CI to Home Assistant 2026.10.4. Validate imports against 2026.11.0 as well.

## [0.13.0] - 2026-11-09

### Added
- Capture direct user light commands, including group toggles, as manual overrides before device feedback loses user attribution. Pending commands fence stale reconciliation dispatch and respect entity control permissions.
- Target-level manual resume policies: timed, until stable vacancy, and until explicitly resumed. Captured policies survive restart; vacancy confirmation starts fresh after restart.
- Configurable unattributed change detection (`all`, `power`, `ignore`), resume-policy explanations, and a `resume` option on `intentional.fire`.

### Fixed
- An unattributed light-off change can become an override even when the previous brightness/color never fully converged. Power evidence is no longer gated on whole-plan satisfaction.
- Late feedback from captured commands cannot replace their requested state; pending transition feedback receives a grace period.
- Vacancy-based manual off waits for retained lighting demand to end, avoiding immediate reactivation when the override releases.

## [0.12.14] - 2026-09-27

### Fixed
- Rule history reads no longer eagerly reparse every stored YAML snapshot when cached counts exist; legacy missing counts are calculated once.
- Rule explanations use backend-parsed authored definitions, preserving legacy `when`/`emit` semantics, nested condition grouping, folded descriptions, and Alert-only outputs instead of inventing editor defaults.
- Guided editing supports backend-parsed block labels and folded descriptions while preserving boolean conditions, outputs, and Keep timing. Unsupported semantic constructs remain explicitly YAML-only.
- Background updates retain overview/detail controls and editor nodes instead of replacing the entire panel DOM.

### Changed
- Load rule history only when opened and refresh only the visible workspace, with a five-second throttle. Policy drafts are not refreshed by unrelated HA activity.
- Fetch current Alerts separately from resolved history. History uses server-side, cursor-based pages of 25 and handles expired cursors explicitly.
- Add rule search, status/group filters, shorter target summaries, friendly entity names, and neutral labels for inactive Alert checks.

## [0.12.13] - 2026-09-27

### Changed
- Show explicit loading, unavailable, and unconfirmed states in the Intent Ledger; rules no longer wait for history loading or an initial validation request.
- Throttle live refreshes without starving updates during busy Home Assistant activity and coalesce overlapping world requests.
- Preserve Visual/YAML editor elements, focus, selection, and scroll position during background updates and validation.
- Explain requested, resolved, and actual Target state, field providers, manual overrides, retries, and transition waits, with direct links to the relevant rule editor section and Home Assistant entity.
- Show resolved Alert history separately from current Alerts, in batches of 25.

### Fixed
- Persist age-only Alert history cleanup even when no new Alert transition occurs, so expired records do not reappear after restart.

## [0.12.12] - 2026-09-27

### Changed
- Cache authored Rule metadata and generation hashes between document changes, avoiding repeated YAML parsing during publication.
- Disable Home Assistant polling for publication-driven sensors and switches.
- VNext script Targets are Effect-only; automation Intents must explicitly enable or disable their Target rather than trigger it.
- Reject removed climate `aux_heat` controls during document preflight and manual-service validation. Use a device-supported `preset_mode` instead; there is no universal replacement preset.

### Fixed
- Convert authored light `color_temp_mired` values to Home Assistant's supported `color_temp_kelvin` service argument.
- Generic notify entities receive only supported message/title fields; mobile action buttons require a separately supported transport.
- Reconciliation waits for bounded service-handler completion so handler failures activate retry backoff instead of being recorded as successful dispatches.
- Bound Effect and Notification delivery and lifecycle saves; cancel stalled workers during unload without acknowledging unfinished delivery.
- Start background workers only after setup completes, tie them to the config-entry lifecycle, clean up failed setup, and remove service handlers on successful unload.
- Move rule-directory filesystem work off the event loop and refresh observed state after awaited setup work.
- Keep the Tick runtime alive after Alert-observation failures.
- Preserve changed light brightness when replacing a manual off override with a manual on override, without capturing unrelated fields.
- Validate and commit Drift proposals against their exact candidate; persist applied-Target evidence and transition grace for restart reconciliation.
- Scope Drift overrides to contested fields and fence out reconciliation after selector ownership changes.

## [0.12.11] - 2026-08-04

### Added
- Rules can configure `manual_override_ttl` for automatically detected Manual overrides; the longest duration among current contributing Rules wins.

### Fixed
- Explicit Home Assistant user changes bypass owned-transition Drift suppression, preventing Intentional from reasserting lights after users turn them off or dim them.
- Shared Target projection problems flag only current winning or contributing Rules as needing attention.

## [0.12.10] - 2026-08-02

### Fixed
- Home Assistant publication tests cover the shared authored-rule status projection contract.

## [0.12.9] - 2026-08-02

### Fixed
- Home Assistant entity publication reuses one authored-rule status projection when deriving rule and room entities instead of computing it twice.

## [0.12.8] - 2026-08-02

### Changed
- Stable Alert observation and Home Assistant entity publication run at a one-second cadence instead of every Tick runtime cycle; state-change pulses still force immediate Alert processing.

## [0.12.7] - 2026-08-02

### Added
- Tick runtime diagnostics split dispatch time across Reconciliation commit, Effects, finalization, and entity publication.

## [0.12.6] - 2026-08-02

### Added
- Intentional health diagnostics report last, average, and maximum Tick runtime stage durations for evaluation, alerting, persistence, Reconciliation, dispatch, lock waiting, and the complete cycle.

## [0.12.5] - 2026-08-02

### Fixed
- Release verification now uses the Engine's public state mapping when checking irrelevant state ingest.

## [0.12.4] - 2026-08-02

### Fixed
- Stable state updates from entities outside Intentional's ingest set no longer contend for the Tick runtime mutation lock.

## [0.12.3] - 2026-07-28

### Changed
- Observed entities retain their last known state and attributes through transient `unknown` and `unavailable` states while explicit availability observations continue to see the raw status.
- Target Reconciliation now defaults to suppressing apply and withdrawal calls while Home Assistant reports a Target as `unknown` or `unavailable`; `unavailable: allow` remains an explicit legacy opt-in.

### Fixed
- Availability transitions no longer emit false state-change pulses or reset stable observation and release conditions.
- Unavailable Targets no longer produce repeated service-call storms during device, integration, or coordinator outages.

## [0.12.2] - 2026-07-20

### Fixed
- Unavailable Target states no longer become Manual overrides.
- Target reports during the first 30 seconds after availability recovery are excluded from Drift promotion, allowing Reconciliation to restore the active desired state after device or coordinator outages.

## [0.12.1] - 2026-07-18

### Fixed
- Singleton Alert Notifications use the rendered Alert summary as their title and description as their message instead of adding a hard-coded Intentional product prefix.
- Grouped Notifications use a dynamic Alert count as their title.

## [0.12.0] - 2026-07-18

### Added
- **First-class durable Alerts** let Authored Rules assert attention state independently of Intents and Effects, including pending, firing, stale, resolved, recurring, pulse-observed, multi-Alert, and timed-severity lifecycles.
- **Alerting policy** adds safe matchers, inherited routes, grouping, active and mute intervals, inhibition, Receiver revisions, fan-out preview, history, rollback, and spike confirmation.
- **Durable Notifications** persist immutable per-destination obligations before dispatch, with retries, repeats, dead letters, persistent-notification cleanup, suppression release, and restart recovery.
- **Operational controls** add acknowledgments, instance and matcher Silences, single-use mobile capabilities, Alert sensors, Alerting health entities, administrator Receiver tests, reset recovery, and redacted HTTP APIs.
- **Alert workspaces** add the Alert Ledger, lifecycle and delivery explanations, multi-Alert guided authoring, policy administration, and production-core timeline simulation.

### Changed
- **Home Assistant compatibility CI** now validates current and previous releases, Home Assistant 2026.6.0 and 2026.5.1, on Python 3.14.
- **Public documentation and security scope** now cover Alert DSL, routing, suppression, Receiver restrictions, mobile capabilities, recovery, and operational APIs.

### Fixed
- Stable Alert observations no longer write the Alert Store or republish entities on every 100 ms Tick runtime cycle.
- In-flight delivery removal, Receiver edits, stale acknowledged episodes, startup evidence, corrupt optional state, capacity degradation, and broad critical Silences fail safely and remain observable.

## [0.11.1] - 2026-07-12

### Fixed
- **Automatic rollback health** clears inactive generation references after the stability window disarms rollback protection.

## [0.11.0] - 2026-07-12

### Added
- **Field-aware withdrawal and adoption** apply explicit withdrawal values only when a field becomes unowned, reveal lower providers first, and can restore the actual value captured at the start of ownership.
- **Hysteretic observations** provide durable enter/exit thresholds with dwell, reload, restart, simulation, and replay support.
- **Shadow dispatch** computes complete Service plans and diagnostics without calling Home Assistant services, detecting Drift, or creating Manual overrides.
- **Reusable authoring declarations** add retention profiles and named local-time windows with deterministic expansion and fingerprinting.
- **Semantic power observations** resolve Home Assistant power sensors by effective device class with area, device, and entity filters.
- **Lifecycle preview and observability** add bounded future horizons, Service-plan history, churn counters, provider-shadow transitions, and richer health/explanation diagnostics.
- **Home Assistant migration assistant** discovers supported automations and produces validated, simulated Intentional proposals without changing or disabling source automations.
- **Automatic generation rollback** safely restores the previous Rule generation after repeated deterministic evaluation failures, with durable pre-dispatch fencing and loop prevention.

### Changed
- **Reconciliation ownership** persists field provenance, adopted values, partial Service-plan progress, and rebased retry delays across restart.
- **Simulation and replay** share reconciliation-aware behavior, including one-shot Effect acknowledgement, withdrawals, shadow plans, and lifecycle persistence.
- **Validation and schema** describe conflict certainty, recency ties, reusable declarations, withdrawal, hysteresis, shadow dispatch, semantic power, migration, diagnostics, and rollback limits.

### Fixed
- **YAML compatibility** preserves legacy last-value handling for duplicate keys in ordinary mappings while rejecting duplicates in new retention-profile and time-window declarations.
- **Reconciliation performance** reuses each Target resolution for shadow-transition accounting and adds a bounded 10 Hz regression workload with shadowing and winner churn.
- **Home Assistant publication coverage** guards stable ticks, registry bursts, shadow transitions, reloads, and restored lifecycle state against redundant entity updates.
- **HA migration discovery** is contract-tested against loaded Home Assistant automation entities and their `raw_config` surface in HA-enabled CI.

## [0.10.2] - 2026-07-12

### Fixed
- **Home Assistant registry cleanup tests** register their config entry before creating linked room-control entities.

## [0.10.1] - 2026-07-12

### Fixed
- **Dynamic Home Assistant entities** wait for successful platform registration before publishing or removing state, preventing `NoEntitySpecifiedError` during rapid Rule and room-control changes.
- **Room-control registry cleanup** removes stale room status and pause entities while preserving current and user-disabled registry entries.

## [0.10.0] - 2026-07-12

### Added
- **Dynamic timed retention** selects `hold.after` from active-duration tiers, applies the first matching local-time adjustment, clamps to a mandatory maximum, and freezes the result when timed retention begins.
- **Durable retention provenance** preserves Rule activation timing and frozen tier, adjustment, duration, and expiry across restart and unchanged reload.
- **Dynamic retention diagnostics** expose the selected tier, time window, clamp, frozen duration, expiry, and remaining time through status, explanation, simulation, and replay surfaces.

### Changed
- **Lifecycle persistence version 2** adds canonical Rule fingerprints while retaining compatibility with existing version-1 retained Intents.
- **Home Assistant time context** uses the configured HA timezone for local retention windows, including DST behavior.

### Fixed
- Dynamic retention no longer produces empty Targets when selector-based Rules reactivate.
- Disable, pause, reactivation, changed Rules, restart, and clock rollback now terminate or preserve activation lifecycles consistently.
- Malformed lifecycle storage fails closed instead of preventing integration startup.
- Visual mode refuses unsupported block and flow dynamic retention mappings without altering raw YAML.
- Volatile retention countdowns no longer cause periodic entity publication or Recorder writes.

## [0.9.3] - 2026-07-12

### Fixed
- **Live device-class membership** uses authoritative Home Assistant state-event metadata changes, avoiding stale semantic membership when registry refresh and state processing race.

## [0.9.2] - 2026-07-12

### Fixed
- **Home Assistant 2026.7 semantic fixtures** register config entries before device association and force attribute-only device-class state updates.

## [0.9.1] - 2026-07-12

### Fixed
- **Home Assistant 2026.7 semantic integration tests** use registry update APIs for area assignment and await asynchronous metadata membership convergence.

## [0.9.0] - 2026-07-12

### Added
- **Purpose-specific semantic observations** describe motion, occupancy, doors, windows, moisture, temperature, and illuminance by area, device, or entity instead of binding Rules to one sensor.
- **Semantic aggregation** supports `any`, `all`, and `none`, binary active/clear vocabulary, numeric comparisons, Rule dwell, retention conditions, and false-to-true State-change pulses.
- **Semantic simulation and replay** accept deterministic entity metadata, derive and drain State-change pulses, and preserve behavior across restart checkpoints.
- **Semantic explanations and schema** expose purpose, scope, aggregation, membership, match counts, edge status, and retention phase.

### Changed
- **Selector membership** resolves effective Home Assistant device classes from entity overrides, original classes, and live state metadata while reacting to area, device, registry, and metadata lifecycle changes.
- **Home Assistant CI** now validates against Home Assistant 2026.7.2 and includes live semantic membership, area precedence, device filtering, state-only entities, and cache invalidation coverage.

### Fixed
- Mixed semantic, ordinary, and legacy selector observations compose without dropping authored conditions.
- Unsupported nested semantic Boolean clauses, edge dwell, hold-local dwell, numeric edge ambiguity, invalid target filters, and purpose-inappropriate vocabulary fail validation instead of silently changing behavior.

## [0.8.5] - 2026-07-12

### Fixed
- **Document-validation coverage** now asserts normalized modifier syntax and distinguishes loader errors from later expression validation errors.

## [0.8.4] - 2026-07-12

### Fixed
- **Rule transaction coverage** now uses valid documents and verifies exact rollback after Store failures.
- **Registry invalidation** uses Home Assistant's synchronous callback contract while retaining burst coalescing.
- **Stable-Tick no-spam coverage** settles deferred setup persistence before measuring steady-state writes.

## [0.8.3] - 2026-07-12

### Fixed
- **Tick unload coordination** now exposes explicit unloading and idle state used to quiesce and resume the runtime safely.
- **Home Assistant integration tests** use supported service, state-machine, publication, and persistence seams on current HA releases.

## [0.8.2] - 2026-07-12

### Fixed
- **Single-Rule file patches** preserve the submitted YAML text while multi-Rule files still replace only the matching authored Rule.
- **Intentional-context state tests** now await the asynchronous serialized state listener.

## [0.8.1] - 2026-07-12

### Fixed
- **Bundled Reconciliation lookup** now exports the entry-scoped runtime key used by the Home Assistant integration and inspection APIs.

## [0.8.0] - 2026-07-11

### Added
- **Target safety policies** control ownership, allowed fields, forbidden automatic states, unavailable behavior, retry ceilings, and user-Authority requirements.
- **Reconciliation-aware simulation** models selectors, actual state, Service plans, Drift, Manual overrides, transitions, retries, pause state, and restart checkpoints.
- **Deep Target explanations** expose field provenance, modifiers, actual-state matching, ownership, pending Drift, retry state, transitions, and revealed winners.
- **Document policy preflight** detects unsafe durable domains, suppression errors and cycles, contradictory constraints, and ineffective modifiers before Rules are stored.
- **Durable Effect outbox** provides at-least-once delivery, bounded retries, restart recovery, dead-letter diagnostics, and bounded lifecycle storage.

### Changed
- **Intentional entity publication** is change-driven and entity-scoped, eliminating the 10 Hz HA event and entity-write fan-out during stable operation.
- **Lifecycle persistence** is mutation-driven, coalesced, failure-backed-off, and capped at one write per second during continuously generated values.
- **Tick runtime mutation ordering** now serializes Rule, listener, service, reload, selector, and unload changes while rejecting stale reconciliation commits.
- **Rule mutations and reloads** validate completely and commit transactionally with optimistic concurrency and exact rollback on persistence or application failure.
- **Selector ingest** is registry-aware, supports state-only entities, reacts to registry membership changes, and no longer requires periodic whole-install state sweeps.
- **Reconciliation retries** use bounded Target-level exponential backoff, resumable multi-call progress, safety-plan supersession, and transition-only diagnostics.
- **Inspection APIs** redact sensitive desired-state fields, while raw documents, history, diagnostics, simulation, and replay require administrator access.

### Fixed
- Stable ticks now produce no Intentional HA events, entity writes, Recorder state changes, Store writes, registry mutations, service calls, Effect calls, or diagnostic growth.
- Reload preserves managed Target ownership until removed or changed Rules complete normal withdrawal.
- Selector-generated Targets now receive the same Target safety policy enforcement as explicit Targets.

## [0.7.37] - 2026-07-11

### Fixed
- **Entity-removal integration coverage** now waits for Home Assistant to finish asynchronous state-change dispatch before verifying cached facts.

## [0.7.36] - 2026-07-11

### Fixed
- **Removed Home Assistant entities** now clear every cached engine fact through the bundled engine API, preventing deleted entities from keeping Rules active.

## [0.7.35] - 2026-07-11

### Fixed
- **Initial Home Assistant state ingestion** now populates Rule facts during config-entry setup, before the first periodic Tick runtime cycle.

## [0.7.34] - 2026-07-11

### Fixed
- **Rule API authorization** now restricts mutations to Home Assistant administrators and rejects non-object JSON payloads cleanly.
- **Manual override reconciliation** no longer reapplies an automation Intent in the same cycle that confirmed Drift is promoted.
- **Selector-backed Intents** now refresh active membership without losing explicit Targets, duplicating overlapping Targets, or compounding modifiers.
- **Multi-target Rules** preserve suppression and selector semantics without duplicating Effects, and suppression follows authored Rule identity safely.
- **Target reconciliation** now distinguishes matched, mismatched, and unobservable Service plan fields to avoid both false matches and repeated calls.
- **Cover and climate Service plans** now apply compatible compound fields without issuing contradictory calls.
- **Tick runtime lifecycle** removes deleted HA state, coalesces lifecycle persistence, isolates storage by entry, and shuts down safely across unload failures.
- **Rule editor round trips** preserve compound conditions, multiple Effects, and nested Effect data while refusing unsupported YAML forms that could lose semantics.
- **Rule validation** now rejects malformed modifier mappings and invalid weighted generator configurations during loading.

### Changed
- **Config entry ownership** is explicitly single-entry so domain services, API routes, and lifecycle state cannot bind to different engines.
- **Conflicting cap and floor modifiers** resolve deterministically and report contradictory bounds in diagnostics.

## [0.7.33] - 2026-06-30

### Fixed
- **Integration timing seam** remains patchable for deterministic Home Assistant runtime tests while using the shared tick runtime clock internally.

## [0.7.32] - 2026-06-30

### Added
- **Tick runtime health** now reports reconciliation-loop liveness, recent tick failures, and pending state-change pulse count through `/api/intentional/health` and `/api/intentional/world`.

### Changed
- **State-change pulse handling** now uses tokenized drain semantics so pulses added during a tick survive to the next reconciliation cycle instead of being cleared before they were observed.

## [0.7.31] - 2026-06-30

### Fixed
- **Tick-loop resilience** now snapshots state-change pulse clearing and records/retries unexpected tick failures, preventing one pulse-set mutation error from permanently stopping reconciliation.

## [0.7.30] - 2026-06-30

### Fixed
- **Storage-backed `patch-rule` updates** now replace only the matching authored rule inside the stored rule document, preserving all other rules and accepting authored multi-target rule IDs before expansion.

## [0.7.29] - 2026-06-29

### Fixed
- **Reload/restart reconciliation** now persists Intentional's target ownership records while targets are still active, so stale light targets can be withdrawn after integration reloads or restarts instead of being stranded with skipped service calls.

## [0.7.28] - 2026-06-28

### Fixed
- **Manual override drift detection** now tolerates small Home Assistant light brightness quantization gaps when matching `brightness_pct` service plans against echoed `brightness` attributes, avoiding false manual overrides after Intentional's own light transitions.

### Changed
- **Reconciliation internals** now own drift classification directly, removing the legacy adapter wrapper and keeping drift decisions with service application state.
- **State ingestion** now scopes most poll ticks to rule-referenced entities plus active targets, while retaining periodic full sweeps for selector-backed rules.
- **Home Assistant adapter code** is split into translator, matcher, signer, and extractor modules to isolate service translation, plan matching, signature freezing, and state-to-manual-intent extraction.

## [0.7.27] - 2026-06-25

### Fixed
- **Rule enable switches** no longer write a new state on every 100ms engine tick, which caused runaway Home Assistant recorder database growth. The continuously-changing elapsed-time attributes (`active_for_ms`, `condition_active_for_ms`, `held_for_ms`, `for_remaining_ms`) are now excluded from the switch entity so Home Assistant's no-change short-circuit suppresses the per-tick writes; live values remain available via the HTTP API and diagnostic sensors.

## [0.7.26] - 2026-06-21

### Fixed
- **Room status sensors** are no longer removed by legacy target-sensor cleanup during sensor setup.
- **Generated room dashboard cards** now use Home Assistant-style room name slugs for suggested entity IDs.

## [0.7.25] - 2026-06-21

### Added
- **Area-derived room controls** now expose per-room pause switches, clear-manual-overrides buttons, and status sensors for Lovelace, inferred from Home Assistant area assignments on rule targets.
- **Intent preview and explain tooling** with `/api/intentional/preview`, `/api/intentional/card`, `/api/intentional/dashboard`, and `/api/intentional/replay`, plus matching `intentionalctl preview`, `card`, `dashboard`, and `replay` commands.
- **Stable context guard alias** via `stable_for`, equivalent to the existing `after`/`for` dwell behavior for debouncing flappy context entities.

## [0.7.24] - 2026-06-18

### Fixed
- **Revealed intent transitions** now use the outgoing higher-confidence intent's withdraw transition when a lower-confidence target intent is revealed, making media-dim restores fade back instead of briefly brightening abruptly.

## [0.7.23] - 2026-06-14

### Fixed
- **Light transition stutter** by suppressing duplicate transition-only service calls while the initial assert transition is still in flight, avoiding immediate reapply with the change transition for the same desired value.

## [0.7.22] - 2026-06-14

### Added
- **Target defaults** can now be authored with document-level `targets:` defaults, producing low-priority baseline intents for managed idle states such as room lights defaulting to off.
- **Intentional API CLI** at `cmd/intentionalctl` provides agent-friendly health, world, rules, validation, dry-run, simulation, history, rollback, and reload workflows.

### Fixed
- **Brightness-only light activations** now remember that their Home Assistant `light.turn_on` service plan activated the target, so final withdrawal can reconcile the light back to off even when the rule did not explicitly set `state: on`.
- **Home Assistant translations** now contain only translation strings, avoiding translation validation failures from schema metadata in current Home Assistant versions.

## [0.7.21] - 2026-06-13

### Fixed
- **Owned Home Assistant context attribution** now tags Intentional service calls and ignores matching returned state updates for drift promotion, reducing false manual overrides from Intentional's own reconciliation actions.

### Added
- **Manual override stability plan** documenting the next integration-hardening steps for context lineage, pending drift gating, mutually exclusive light color modes, diagnostics, Repairs, and targeted state tracking.

## [0.7.20] - 2026-06-13

### Fixed
- **Manual light color overrides** now prevent lower-priority alternate color modes from being mixed into the composed target, avoiding color-temperature reassertions when users pick an RGB/XY color.

## [0.7.19] - 2026-06-13

### Fixed
- **Manual off while active** now waits for drift confirmation instead of immediately reasserting the automation target, allowing user off overrides to win while presence remains on.

## [0.7.18] - 2026-06-12

### Fixed
- **Restart-time linger finalization** now restores expired lingered intents as pending withdraw work, so lights do not stay on when a release window expires while Home Assistant is restarting.
- **Visual editor rule list** now shows authored storage rules instead of expanded runtime target rules.

### Changed
- **Visual editor lifecycle UI** no longer exposes target-level `linger`; use rule-level `hold` for retention semantics.

## [0.7.17] - 2026-06-12

### Fixed
- **Active intent retry** now rechecks actual Home Assistant state before suppressing duplicate service calls, so ignored activations retry after the transition/grace window even if HA emitted no state-change event.

## [0.7.16] - 2026-06-12

### Fixed
- **Ignored light activations** now retry instead of being promoted to short-lived manual off overrides when Home Assistant accepts `light.turn_on` but the light remains off without HA user context.

## [0.7.15] - 2026-06-12

### Fixed
- **Withdraw/reactivation reconciliation** now reasserts an active intent when a target is still matching only because a previously issued withdraw is pending/in-flight.

## [0.7.14] - 2026-06-12

### Fixed
- **Home Assistant startup completion** by registering Intentional's long-lived tick loop as a background task instead of a setup task that HA bootstrap waits on.

## [0.7.13] - 2026-06-12

### Fixed
- **Withdraw reconciliation** now keeps withdrawn light/switch targets pending until Home Assistant reports the target state matches the requested off state, retrying the withdraw after the transition/grace window if the device ignored the first off call.
- **False drift overrides from owned actions** are reduced by suppressing drift detection briefly after Intentional service calls and by shortening auto-detected drift override TTLs. Explicit `intentional.fire` manual overrides keep their normal TTL.
- **User changes after withdraw** with Home Assistant user context cancel pending withdraw retries so Intentional does not fight an explicit UI/service action.

## [0.7.12] - 2026-06-12

### Fixed
- **Sidebar editor upgrade visibility** by versioning the registered panel module URL, forcing browsers to fetch the new bundled editor after an integration upgrade instead of reusing the previous JavaScript module.

## [0.7.11] - 2026-06-12

### Added
- **Visual sidebar rule editor** with form-based rule details, conditions, lifecycle hold settings, target intents, effects, live validation, dry-run preview, simulation, and YAML escape hatches.
- **Local panel development harness** at `tools/serve_intentional_panel.py` for testing the bundled editor with mocked Home Assistant state and pure-engine validation before installing on a live instance.

## [0.7.10] - 2026-06-12

### Fixed
- **Validation stability warnings** now treat `hold.until.for` as retention for presence-driven light rules, avoiding false warnings after migrating from target `linger`.

## [0.7.9] - 2026-06-12

### Added
- **Stable hold release conditions** with `hold.until` and `hold.until.for`, allowing rules to remain active until an off/absence condition has been continuously true for a configured duration.
- **Lifecycle diagnostics** in rule status, world model, explain responses, and rule switch attributes: `phase`, `active_for_ms`, `condition_active_for_ms`, and `held_for_ms`.
- **Rule grouping metadata** via top-level `group` and `profile` fields for mode/profile-oriented authoring.
- **Simulation API** at `/api/intentional/simulate` for evaluating proposed YAML over a timeline of state changes without applying Home Assistant services.

## [0.7.8] - 2026-06-12

### Added
- **Lifecycle rule vocabulary** with `while`, `after`, and `hold` as the primary way to describe stateful situations. `hold.while` retains an already-active intent while a secondary situation remains true, and `hold.after`/`hold.after_when_stops` controls withdrawal delay after the hold condition stops.

### Changed
- **Rule documentation and schema** now present `while -> intent` as the preferred mental model, while still accepting existing `observe` rules.

## [0.7.7] - 2026-06-12

### Fixed
- **Rule switch active semantics** now treat lingering active intents as active while keeping `condition_firing` as the raw current condition state.

## [0.7.6] - 2026-06-12

### Added
- **Runtime diagnostics ring and API** at `/api/intentional/diagnostics`, recording recent rule fire/withdraw events, service applications/failures/skips, effect applications/failures, and drift promotions.
- **Validation warnings** for presence-driven light rules without dwell/linger and live light target capability mismatches such as unsupported color temperature or color fields.
- **Clearer world model fields**: `/api/intentional/world` now includes `authored_rules` and `active_rules` separately from resolved `desired_records`.

### Changed
- **Authored rule switch runtime attributes** now aggregate expanded multi-target runtime rules back onto the authored rule ID, so rule switches keep `state` as enabled/disabled while exposing accurate `active`, `condition_firing`, `targets`, and related debug attributes.
- **Failed service-call backoff** now suppresses repeated retries of the same failing target/signature for 30 seconds and records the failure in diagnostics.

## [0.7.5] - 2026-06-12

### Fixed
- **Invalid Home Assistant light payloads**. Optional light service fields with `None` values are now omitted instead of being sent to Home Assistant, preventing repeated failed `light.turn_on` calls such as `effect: None` for generated ambient light rules.

## [0.7.4] - 2026-06-10

### Changed
- **Sidebar rule editor now uses a focused rule workflow**. The rules list is de-duplicated by authored rule id, selecting a rule opens a per-rule YAML editor, and the primary save action patches that rule instead of forcing full-document editing.
- **New rule creation is visible and editable**. The New button opens a draft rule in the focused editor instead of silently appending YAML to the full document.
- **Full-document YAML editing is now an explicit advanced mode** behind the Document YAML action.

## [0.7.3] - 2026-06-10

### Added
- **Storage-native authored rule document API** at `/api/intentional/rules/document`, so editors can read/write the HA storage document without synthetic file semantics.
- **Bundled Intentional sidebar panel** for storage-backed rule editing. The first version provides a rule list, YAML document editor, validation, dry-run preview, save, and rollback history.
- **Repo-local AI agent skill** at `.agents/skills/intentional-api/SKILL.md` documenting safe use of the Intentional HTTP API for inspection, edits, dry-run, history, rollback, and debugging.

### Fixed
- **Manual override drift handling**. HA state drift is now observed first and only promoted to a user override after it remains stable beyond a confirmation window outside owned transition grace periods. Promoted user/manual intents for the same target replace the previous target-scoped manual override instead of accumulating duplicate active intents.

## [0.7.2] - 2026-06-08

### Added
- **Additional generated durable value strategies**: `walk`, `weighted_sample`, `gradient`, and `noise`, alongside the existing `sample` generator. These support smoother ambient light behavior without using software animations or transient runtime entities.

### Fixed
- **CI E2E config-flow expectations** for storage-backed authored rules. The Home Assistant Configure flow tests now assert the synthetic `stored-rules.yaml` storage document instead of the old file create/edit/delete manager behavior.

## [0.7.1] - 2026-06-08

### Fixed
- **CI integration test coverage** for storage-backed reload behavior. The HA integration test now edits the stored rule document instead of expecting `intentional.reload` to read newly-created YAML files from disk.

## [0.7.0] - 2026-06-08

### Added
- **Storage-backed authored rules**. Intentional now stores authored rules in Home Assistant storage and imports existing YAML files once when no stored rule document exists. YAML remains the Configure-panel, API, import, and export format through a synthetic `stored-rules.yaml` document.
- **More natural Home Assistant rule entities**. Authored rules appear as config switch entities with richer status attributes such as `active`, `condition_firing`, `targets`, `desired`, `authority`, `confidence`, `reason`, `labels`, and `active_intent_count`.
- **Reload rules button** as a Home Assistant config entity.

### Changed
- **Reduced entity registry bloat** by no longer creating per-target intent sensors or per-target clear-manual-override buttons. Legacy per-target entries are cleaned from the registry on setup; per-target override clearing remains available through the `intentional.clear` service.
- **Rule entity lifecycle** now reconciles with stored authored rules, dynamically adding new rule switches and removing deleted rule switch registry entries on refresh.
- **Documentation** now treats rules as authored intents stored in Home Assistant, with YAML as an editing/import/export format. The old VNext migration/design document was removed.

## [0.6.3] - 2026-06-08

### Fixed
- **False light drift for clamped Kelvin values**. HA devices that report a nearby achievable `color_temp_kelvin` value, such as `2702` for a requested `2700`, now satisfy reconciliation instead of looking permanently out of sync.

## [0.6.2] - 2026-06-08

### Added
- **Home Assistant UI controls** for Intentional: a global automation enable switch, per-rule enable switches that persist `enabled: true/false` in YAML, and clear-manual-override buttons globally and per target.
- **README guidance** for generated values and Home Assistant UI controls.

## [0.6.1] - 2026-06-08

### Fixed
- **HACS release eligibility metadata** by adding root `hacs.json`. The same metadata remains in the integration folder for compatibility, but HACS evaluates new releases from the repository root.

## [0.6.0] - 2026-06-08

### Added
- **Generated intent values** with field-local `generate.kind: sample`. Active intents can now periodically sample durable desired-state fields from a list, optionally using fixed or random `every` intervals and fixed or random HA-native `transition` durations. Generated values persist across lifecycle restore and avoid repeating the same sample when alternatives exist.

### Changed
- **Bundled engine sync** now includes the new generation module.

## [0.5.1] - 2026-06-07

### Fixed
- **CI regression test fixture** for transition-policy withdrawal revealing a lower-priority intent. The test now gives the ambient fallback rule lower confidence than the presence rule it is meant to sit behind.

## [0.5.0] - 2026-06-07

### Added
- **Resolved-state transition policies** for VNext intents via `apply.transition.assert/change/withdraw`. Intentional now chooses HA-native transition durations based on whether a resolved target is first asserted, changes while still desired, or withdraws.
- **Withdrawal reconciliation without durable off intents**. When a safe on/off domain (`light`, `switch`, `input_boolean`, `fan`, `siren`) loses its final `state: on` desire, Intentional can issue a default `off` service call using the withdrawn intent's `withdraw` transition. If another lower-priority intent remains, Intentional reconciles to that revealed state instead of calling off.

## [0.4.4] - 2026-06-07

### Fixed
- **Stale `/api/intentional/health` version reporting**. The health endpoint now reads the bundled engine runtime version instead of returning a hardcoded string, and manifest/runtime/API version consistency is covered by tests.

## [0.4.3] - 2026-06-07

### Fixed
- **Invalid light service payloads from merged manual/automation intents**. Light service planning now emits at most one brightness representation and one color descriptor before calling `light.turn_on` or `light.toggle`, preventing HA validation errors such as `two or more values in the same group of exclusion 'Color descriptors'` when manual state-drift intents carry current light attributes.

## [0.4.2] - 2026-06-07

### Fixed
- **Stale live-rule intents after rule edits**. Reloading a level observation rule with the same `id` but a changed target/value now drops the old rule-bound intent so the next evaluation recreates it from the current rule definition. Edge-created TTL intents and manual/user intents are still preserved across reloads.

## [0.4.1] - 2026-06-07

### Fixed
- **Blocking I/O in HTTP rule-file endpoints** introduced in v0.4.0. `GET /api/intentional/rules`, rule read/write/delete, and patch-by-rule-id now route rule-file work through `hass.async_add_executor_job` via the API's `_rule_file_job` seam. This fixes HA warnings for `scandir`, `read_bytes`, and `open` on the event loop.

### Added
- **API blocking-I/O regression guards** in `tests/test_config_flow_no_blocking_io.py` so future API rule-file endpoints cannot call sync rule-file helpers directly from async view handlers.

## [0.4.0] - 2026-06-07

### Added
- **VNext `observe -> intent` DSL draft** with structured observations, multi-target intents, scenes, selector expansion, inline animations, effects, metadata, suppression, TTL, and linger semantics.
- **Persistent lifecycle records** for edge-created TTL intents, lingering intents, manual overrides, and once-per-activation effect dedupe state. The HA integration restores these records after rule load and saves them during the tick loop.
- **Agent-facing endpoints**: schema, validation, dry-run, world model, and generation-guarded patch-by-rule-id editing.
- **Desired/status world model** exposing desired records, lifecycle records, selector diagnostics, actual state snapshots, and actual-vs-desired conditions.
- **Jinja rendering** for scalar `intent` values and `effect.data`, including native numeric coercion through Jinja's native environment.
- **Dynamic `observe.select`** with `any`, `all`, and `none` modes plus selector provenance diagnostics.
- **Architecture deepening modules** for lifecycle persistence, templates, selector matching, reconciliation status, capability policy, VNext records, and bundled-engine sync.

### Changed
- **Intent/effect separation is stricter**: durable `intent` rejects action-like fields such as `state: toggle` and remote `command`; these must use `effect`.
- **Reconciliation skips redundant HA calls** when actual HA state already matches the desired record.
- **Rule-file editing** now uses a deeper rule workspace module with generation hashes and safe patch semantics.
- **Bundled engine sync** is now repeatable via `tools/sync_bundled_engine.py`.

### Notes
- Test counts: 375 local tests pass, with 8 HA-dependent tests skipped when Home Assistant is not installed locally. CI runs the full HA harness.
- This release is a large VNext foundation release. The VNext DSL remains marked as `vnext-draft` while compatibility with the legacy `when`/`emit` format is preserved.

## [0.3.4] - 2026-06-05

### Fixed
- **Blocking I/O on the event loop in the config flow options handlers** (v0.3.0 origin, 4 versions live before being reported). `async_step_rules`, `async_step_edit_existing`, `async_step_edit_new`, and `async_step_delete_pick` all called `rule_files._list_rule_files` / `_read_rule_file` / `_write_rule_file` / `_delete_rule_file` *synchronously*. HA logged `Detected blocking call to scandir/read_text/write_text/unlink` and the flow returned 500 — every click in the "Manage rules" hub hit this. Fix: route all four operations through new module-level `_*_in_executor` helpers that wrap each call in `hass.async_add_executor_job`. `_validate_rule_dir` stays sync (pure-string validation, no I/O).
- **Invalid `rows` key in `TextSelector` configs** (v0.2.0 origin, 4 versions live). All four `{"text": {"multiline": True, "rows": N}}` literals used `rows`, which is not a valid `TextSelectorConfig` key on any HA version. HA's `validate_selector` raises `InvalidData` ("extra keys not allowed @ data['rows']") at flow-show time → 500. Fix: drop the `rows` key from all four selectors. The frontend defaults to a sensible multiline height without it. Valid keys: `read_only`, `multiline`, `prefix`, `suffix`, `type`, `autocomplete`, `multiple`.

### Added
- **`tests/test_config_flow_no_blocking_io.py`** — four static regression guards that fail the build on the exact bug classes that bit us:
  - `test_no_sync_rule_files_called_from_config_flow` — fails if `_list_rule_files` / `_read_rule_file` / `_write_rule_file` / `_delete_rule_file` is called directly from `config_flow.py`. AST-inspected, so it can't be accidentally disabled. (Note: the import check is `node.module in {"rule_files", ends-with-".rule_files"}` because the AST resolves `from .rule_files import X` as `module="rule_files", level=1`, not `".rule_files"`. The first version of this test had a wrong check that matched nothing and silently passed — caught during regression testing.)
  - `test_validate_rule_dir_may_be_called_sync` — documents the one allowed sync callsite (pure-string validation).
  - `test_executor_wrappers_use_hass_async_add_executor_job` — fails if any of the four `_*_in_executor` helpers stop using the executor. Defends against "I optimized it to be sync because it's only one call" regressions.
  - `test_no_invalid_text_selector_keys` — fails if any `{"text": {...}}` literal in `config_flow.py` uses a key not in `TextSelectorConfig`'s schema. Catches the `rows` bug class. (Uses regex over source rather than importing `TextSelectorConfig` so the test runs without HA installed.)
- **`tests/test_e2e_config_flow.py`** — 15 end-to-end config-flow tests that drive the *real* HA flow manager (`hass.config_entries.options.async_init` / `async_configure`) through a real `HomeAssistant` test instance. This is the runtime complement to the AST guards. Coverage:
  - User flow: initial form, rejects relative/empty paths, creates entry, prevents duplicate entries
  - Options flow: init doesn't 500, shows menu with `general` + `rules`, lists files, create/edit/delete rule (asserts file on disk AND engine state updated), general step changes dir + rejects invalid paths
  - `test_options_flow_uses_executor_for_io` — wraps `hass.async_add_executor_job` and asserts the config flow actually goes through it for `_list_rule_files` and `_read_rule_file`. Catches "I optimized it to be sync" regressions at runtime.
  - `test_no_blocking_io_warnings_during_full_options_flow` — drives the full flow end-to-end as a smoke test.
- **CI workflow updates** (`ci/test.yml`):
  - Pins `homeassistant==2026.5.1` and `pytest-homeassistant-custom-component==0.13.316` explicitly. The local venv was on HA 2026.2.3, the live cluster on 2026.5.1 — the version difference is what hid three of the four bugs. Pinning means CI tests the same HA users run.
  - Adds a dedicated step for the e2e tests in a *separate* `pytest` invocation. The e2e tests have to run in a fresh Python process because `pytest-homeassistant-custom-component` ≥ 0.13.250 has a `@singleton` translation cache that gets polluted by `services.yaml` `required: true` bools after a config flow is exercised. The next test in the same process then crashes in `_validate_placeholders` with `TypeError: expected str, got bool`. See the docstring at the top of `test_e2e_config_flow.py` for the full root-cause analysis.
  - Adds a step for the HACS smoke-load test (`test_hacs_load.py`) explicitly so it's obvious in CI which step guards the v0.3.1 bug class.

### Notes
- The four bugs fixed in v0.3.3 + v0.3.4 all had a common shape: they only manifested in real HA (not the local venv), only on specific user actions (Configure → rules hub), and only after HA's runtime had a chance to load something. Every one of them would have been caught by the new tests in this release. The release-checklist skill has been updated to require an e2e config flow smoke test before any release.
- Test counts: 250 unit/integration tests + 15 e2e + 1 optional bonus = 266 total. The e2e tests must be run in a separate `pytest` invocation; the default `pytest` invocation deselects them via `-m "not e2e_config_flow"`. CI runs both invocations.

## [0.3.3] - 2026-06-05

### Fixed
- **Options flow 500 on Configure** — `IntentionalOptionsFlow.__init__` did `self.config_entry = config_entry`, which raises `AttributeError: property 'config_entry' has no setter` on HA 2025+ (where `OptionsFlow.config_entry` is a read-only property). Configure now works. Fix: inherit from `OptionsFlowWithConfigEntry` (the documented base for custom integrations), which sets `self._config_entry` correctly and inherits the parent's read-only `config_entry` property.
- **Blocking scandir in `_maybe_install_starter_rules`** — `starter_source.glob("*.yaml")` was called inline in `async_setup_entry`, blocking the event loop on every integration load. HA logged `Detected blocking call to scandir` and the bootstrap timed out waiting on the tick loop task. Fix: wrap the entire glob+copy loop in a single `hass.async_add_executor_job` call.
- **Missing `services.yaml`** — HA logged `Failed to load services.yaml for integration: intentional` (warning, not fatal, but noisy). Added a services.yaml with descriptions for `fire`, `activate_scene`, and `reload`.

### Added
- **`test_options_flow_inherits_from_modern_base`** — regression guard that fails if `IntentionalOptionsFlow` doesn't inherit from `OptionsFlowWithConfigEntry`. Catches the v0.3.3 bug class.
- **`test_options_flow_instantiable_with_config_entry`** — bonus test that actually constructs the flow with a fake config entry. Skipped if HA's frame helper isn't set up (i.e. outside the HA test harness).
- **`test_no_blocking_io_in_async_paths`** — static AST-based check that fails if any blocking I/O call (`.glob()`, `.iterdir()`, `.scandir()`, `.listdir()`) appears in an async function and is NOT wrapped in `hass.async_add_executor_job`. Catches the v0.3.3 scandir bug class.

### Notes
- This release has integration code changes (unlike v0.3.2 which was only an import fix). Three real bugs fixed, all caught by the live HA instance but not by local CI.
- The local test suite was green on v0.3.2 because (a) it uses HA 2026.2.3 in the venv, (b) no test exercised the Configure flow, and (c) no test caught inline blocking I/O in async functions. v0.3.3 closes those test gaps.

## [0.3.2] - 2026-06-05

### Fixed
- **`rule_files.py` used a bare `from _engine import ...` instead of a relative `from ._engine import ...`** — this is the v0.1.4 bug class (HACS install pattern). The bare import only resolved when the integration's own directory was on `sys.path` (true for our local tests because the conftest added it; not true for HACS user installs). Result: HACS users got `Platform intentional.config_flow not found` on the just-released v0.3.1, exactly the v0.1.4 "Invalid handler specified" failure mode.

### Added
- **`tests/test_hacs_load.py`** — a smoke-load test that runs the integration import in a fresh subprocess with only `custom_components/` on `sys.path` (the actual HACS contract). This is the test that would have caught the v0.3.1 bug. Uses a subprocess because the HA test harness caches integration state in module namespaces that survives in-process cleanup.
- **`test_no_bare_engine_imports_in_integration`** — a static check that fails the build if any integration module imports `_engine` as a top-level package. Complements the existing `test_no_absolute_intentional_imports_in_integration` (which only caught `from intentional.X`, not `from _engine`).
- **Conftest.py comment** updated to document the sys.path entry that's necessary for the HA test harness but masks the v0.3.1 bug class — and pointing future maintainers at the new smoke-load test that compensates for it.

### Notes
- This is a hotfix release. v0.3.1 was broken for all HACS users on install; v0.3.2 is identical to v0.3.1 except for the `rule_files.py` import fix. No integration code changes.
- CI is green: 244/244 tests pass locally (was 242 before this fix; +1 for the smoke-load test, +1 for the bare-import check). The new tests run as part of the unit test step in `ci/test.yml` — no workflow changes needed.
- The full test suite (244 tests) now passes in 6.7s locally, which is a bonus — the v0.3.1 baseline had pre-existing test isolation issues in `test_integration.py` that were hidden by CI's split test execution. The subprocess-based smoke-load test also fixed those.

## [0.3.1] - 2026-06-05

### Fixed
- **CI workflow now stable** — 17 commits hardening `ci/test.yml` against the Home Assistant test harness
  - Integration tests no longer hang on `async_block_till_done` (tick loop now respects a stop event; autouse fixture unloads entries)
  - `register_api` is guarded so it doesn't blow up in test environments
  - `conftest.py` adds `custom_components/intentional/` to `sys.path` (in addition to `src/`) so the integration is loadable as `custom_components.intentional.*`
  - Integration tests skip cleanly when `homeassistant` isn't installed, instead of erroring
  - `[all-tests]` extra includes `[dev]` deps (ruff) so lint and tests can share a single `pip install`
  - `pytest-homeassistant-custom-component` is allowed to pin its own HA version
  - API tests use `hass_client_no_auth` to exercise the auth requirement
  - Lint cleanup: import order, unused imports
- **Bundle sync drift** — `src/intentional/` and the bundled `_engine/` are now cross-checked by `ci/check-bundle-sync.py` in CI, not just locally
- **CI runs in ~2 minutes** for future PRs (down from the 5-minute initial run that included a full HA install)

### Notes
- No changes to integration code, the engine, the API, the config flow, or the rule format. Users on v0.3.0 will see no functional difference — this release exists to keep the released tag aligned with a green-CI `main`. Per the v0.1.1 lesson, manifest version must match the git tag or HACS strict-mode refuses to load the integration.

## [0.3.0] - 2026-06-04

### Added
- **HTTP API** for external agents: 6 endpoints at `/api/intentional/*`
  - `GET /health` — integration status, engine state
  - `GET /rules` — list rule files
  - `GET/PUT/DELETE /rules/{file}` — manage rule files
  - `POST /reload` — trigger reload
  - `GET /state` — engine state snapshot (active intents by target)
  - `GET /explain/{target}` — why is target in this state? (debugging aid)
  - All endpoints require HA bearer-token auth (same as rest of HA API)
- **Integration test suite** (`tests/test_integration.py`) using `pytest-homeassistant-custom-component`
  - 10 tests covering setup, services, sensors, rule loading, reload, API auth, unload
  - Tests skip gracefully when HA isn't installed
- **GitHub Actions workflow** in `ci/test.yml` (lives in `ci/` not `.github/workflows/` to avoid the workflow-scope issue)
  - Lint, bundle sync check, unit tests, integration tests
  - 5-min runtime on a fresh runner
- **Bundle sync check** (`ci/check-bundle-sync.py`) catches drift between `src/intentional/` and the bundled `_engine/`
- **aiohttp** added to test dependencies for the API unit tests
- **`[all-tests]` extra** in `pyproject.toml` installs the heavy HA test harness

## [0.2.0] - 2026-06-04

### Added
- **UI rule editor**: configure integration → Rules → list/create/edit/delete rule files via multi-line YAML editor
  - Validates YAML before writing
  - Rejects path-traversal attempts on filenames
  - Auto-reloads after save
- **Starter rules** (`starter_rules/welcome.yaml`) auto-installed on first install
- **`rule_files.py`** module extracted from `config_flow.py` so it's unit-testable without HA
- **33 new tests** in `test_config_flow.py`

### Fixed
- **`No module named 'custom_components.intentional.sensor'`** — renamed `entity.py` → `sensor.py` to match HA's platform loader convention
- **Rule directory auto-creation** now happens *before* initial load, not after, so no spurious error on first install

## [0.1.1] - 2026-06-04

### Fixed
- Manifest version bumped to 0.1.1 to match the v0.1.1 tag (HACS strict-mode rejected the previous mismatch)

## [0.1.0] - 2026-06-04

### Added
- Initial release
- `Intent` data model with three-tier authority (sensor/automation/user) and confidence-based tiebreakers
- `AnimationSpec` with four kinds: pulse, breath, cycle, flash
- `ResolvedIntent` output of the compositor
- `resolve_intents()` — pure compositor with the 7-step composition pipeline
- `parse_when()` — safe recursive-descent parser for `when:` expressions
- `evaluate_when()` — AST evaluator
- `load_rules()` / `load_rules_from_string()` — YAML rule loader with strict schema validation
- `parse_duration()` — accepts `500ms`, `1.5s`, `2h`, `1h30m15s`
- `Engine` — orchestrator with state, rule evaluation, intent lifecycle, animation ticking
- **Scene support**: rules can reference HA scenes via `emit.scene: scene.xxx` instead of `emit.target:`. Integration layer fires `scene.turn_on` for these rules, bypassing the compositor.
- `intentional.activate_scene` service for manually firing scene rules from automations/buttons
- HACS custom component: `custom_components/intentional/`
- Config flow (UI setup) and options flow
- Services: `intentional.fire` (manual user intent), `intentional.activate_scene` (manual scene), `intentional.reload` (hot reload)
- Sensor entities: per-target resolution state + engine summary
- Hot reload of rules via directory watcher
- Example rule files in `examples/` (7 files, including scenes)
- Full test suite: 174 tests across 9 test modules
- GitHub Actions CI for Python 3.11, 3.12, 3.13 with ruff and coverage
