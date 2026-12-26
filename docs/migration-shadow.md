# Shadow a Home Assistant migration offline

Save the response from the admin migration proposal API as `proposal.json`.
Discover sources with `GET /api/intentional/migrate-ha` and inspect support
with `GET /api/intentional/migrate-ha/{entity_id}`. In your existing authenticated
API client, send `POST /api/intentional/migrate-ha/propose` with
`{"entity_id":"automation.hall_lights"}`. This endpoint generates a proposal
without changing Home Assistant. Keep the response and history on your machine.
See the [migration API](api.md#ha-automation-migration).

From the repository root, run the following synthetic example. For your own
comparison, substitute the saved response and a local Recorder history export.
Select every trigger and target explicitly. See [capture inputs](replay-capture.md)
for the history format. Select `--attribute light.hall:brightness` when comparing
absolute brightness.

```sh
export PYTHONPATH=src:.
python -m tools.replay_capture \
  --history tools/migration_shadow_examples/history.json \
  --entity binary_sensor.hall --entity light.hall \
  --start 2026-01-15T18:00:00Z --end 2026-01-15T18:05:00Z \
  --timezone UTC > capture.json
python -m tools.migration_shadow \
  tools/migration_shadow_examples/proposal.json capture.json
```

The example shows one same-millisecond match and one divergence at 120 seconds.
The report contains counts and relative times, without entity IDs, raw values,
fingerprints, or proposal diagnostics. Intervals group successive observations
with the same classification within one projected field episode. Their bounds
are sample times, so an interval does not establish continuous agreement.
Targets are numbered in entity ID order among comparable targets.

- `match` requires a fresh usable sample agreeing with the proposed value and
  an earlier usable baseline that differed. `coalesced_match` uses the same
  evidence but the sample and projected activation share a millisecond.
- `divergence` requires a fresh usable mismatch strictly after activation and
  at or beyond the grace period. Earlier mismatches are `within_grace`.
  Grace defaults to 2 seconds and can be set with `--grace-ms` (0–60000).
- `preexisting`, `missing_observation`, and `missing_trigger_edge` provide no
  match evidence. The first includes target values already in the desired state
  when projection began. The last covers projections active at capture start.
  Missing or unavailable trigger samples suppress the comparison for the window.
  A window with no activation produces no match evidence.

The tool reads standalone proposal YAML and uses the checkout's pure simulator.
Merged validation and interactions with existing rules are outside the comparison.
It supports immediate literal state and numeric-state conditions, explicit
light and switch on/off fields, and absolute integer light brightness.
Other proposed attributes are counted as unsupported. Fixed trigger timers,
extra rule features, and YAML anchors, aliases, tags, and duplicate keys are
rejected. Current multi-trigger responses may contain YAML aliases and are
therefore rejected. The proposal API reports known unsupported source
features. Cross-check the original automation in your own setup because the
response cannot establish the semantics of source options omitted by conversion.

Recorder timing and state agreement do not identify which automation acted.
Recorder gaps, overwritten transitions, integrations, and automations outside
the proposal can all affect the result. The shadow models the proposed level
while active and ignores inactive target changes and withdrawal effects. It
runs entirely on files, leaves automations enabled and unchanged, and provides
no migration approval.

Regenerate saved proposals with a converter that rejects unsupported trigger
options before comparing them. Older exports may have silently dropped edge
filters such as `not_from` and `not_to`, per-trigger enablement, or a numeric
`value_template`. The response contains a source fingerprint but omits the
source trigger options, so the shadow tool cannot identify affected older
exports. Treat their comparison results as unverified.
