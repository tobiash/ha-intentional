# Review draft impact

Review changes compares current desired state from `GET /api/intentional/world` with
candidate desired state from `POST /api/intentional/preview`. It shows new targets,
changed values and potential withdrawals. Existing drift lists readable actual
values that differ from otherwise unchanged desired values. Current modifier
context is shown on changed fields when the world supplies it. The review also
compares enabled modifier declarations from published and candidate validation
results, including settings that do not change the resolved value.

Candidate preview seeds a fresh engine with tracked state. It lacks live selector
expansion, lifecycle history and target policies. Dry-run starts without tracked
state, so it cannot supply the live baseline. Preview simulates candidate effects
through 60 seconds. It cannot establish whether those effects are new or whether
they will run on publish. Candidate modifier attribution and the device outcome
of withdrawals are unknown. Missing live data is reported explicitly.

Review sends read-only requests. Applying still requires a successful candidate
preview and uses the existing draft fingerprint and publication generation checks.

Optional world and published validation comparisons time out after 1.5 seconds.
A live hold, linger or manual override can sustain values the fresh candidate
evaluation omits. Review reports those omissions as unknown lifecycle impact.

Rules with selectors can make the horizon preview return HTTP 400 with
`Missing simulated selector memberships`, even when the draft leaves those
rules unchanged. This is an existing preview limitation. A failed candidate
preview keeps Apply unavailable.
