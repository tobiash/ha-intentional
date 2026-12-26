const ACTIVITY_LIMIT = 500;
const ACTIVITY_RANGES = new Map([
  ["1", "Last hour"], ["24", "Last 24 hours"], ["168", "Last 7 days"],
  ["720", "Last 30 days"], ["", "All retained activity"],
]);

const ACTIVITY_ACTIONS = new Map([
  ["cause_changed", "Primary control changed"],
  ["cause_released", "Primary control ended"],
  ["manual_override", "Manual override captured"],
  ["manual_cleared", "Manual override cleared"],
  ["service_applied", "Home Assistant accepted the service call"],
  ["service_failed", "Service call failed"],
  ["service_denied_target_policy", "Target policy blocked the service call"],
  ["service_target_policy_recovered", "Service call policy denial cleared"],
  ["withdraw_skipped_target_policy", "Target policy skipped withdrawal"],
  ["withdraw_cancelled_user_change", "A user change cancelled withdrawal"],
]);
const ACTIVITY_WITHDRAWAL_ACTIONS = new Map([
  ["service_applied", "Home Assistant accepted the withdrawal call"],
  ["service_failed", "Withdrawal call failed"],
  ["service_denied_target_policy", "Target policy blocked withdrawal"],
  ["service_target_policy_recovered", "Withdrawal policy denial cleared"],
]);
const ACTIVITY_REASONS = new Map([
  ["observe_only", "Target policy allows observation only"],
  ["field_not_allowed", "Target policy disallows a field"],
  ["automatic_state_forbidden", "Target policy disallows the automatic state"],
  ["user_authority_required", "Target policy requires user authority"],
  ["target_unavailable", "Target was unavailable"],
  ["max_retries_exhausted", "Retry limit reached"],
]);

function renderActivityEvent(event) {
  const withdrawal = event.withdraw === true;
  const action = (withdrawal ? ACTIVITY_WITHDRAWAL_ACTIONS.get(event.kind) : null)
    || ACTIVITY_ACTIONS.get(event.kind) || "Unrecognized activity";
  const reason = event.kind === "service_target_policy_recovered"
    ? null : ACTIVITY_REASONS.get(event.policy_code);
  const source = event.source === "manual" ? "Manual control"
    : event.source === "rule" && event.rule_id ? `Rule ${event.rule_id}` : null;
  const cause = event.kind === "manual_override" || event.kind === "manual_cleared" ? ""
    : source ? `${withdrawal || event.kind === "cause_released" ? "Previous" : "Recorded"} primary cause · ${source}`
      : "Primary cause unknown";
  return `<li><strong>${escapeHtml(action)}</strong> ·
    <span>${escapeHtml(event.target)}</span> · <span>${escapeHtml(formatMsTimestamp(event.timestamp_ms))}</span>
    ${cause || reason ? `<div class="muted">${escapeHtml([cause, reason].filter(Boolean).join(" · "))}</div>` : ""}</li>`;
}

function formatMsTimestamp(value) {
  if (value == null) return "Unavailable";
  const date = new Date(Number(value));
  return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString();
}

function sortAlerts(alerts) {
  const severityRank = { critical: 0, warning: 1, info: 2 };
  const attentionRank = (alert) => {
    const suppressed = Array.isArray(alert?.suppression) && alert.suppression.length > 0;
    if (alert?.state === "firing" && !alert?.acknowledged && alert?.evaluation_status !== "stale" && !suppressed) return 0;
    if (alert?.state === "pending") return 1;
    if (alert?.state === "firing" && alert?.evaluation_status === "stale") return 2;
    if (suppressed) return 3;
    if (alert?.state === "firing" && alert?.acknowledged) return 4;
    if (alert?.state === "resolved") return 5;
    if (alert?.state === "inactive") return 6;
    return 7;
  };
  return [...(alerts || [])].sort((left, right) => {
    const ranked = attentionRank(left) - attentionRank(right)
      || (severityRank[left?.severity] ?? 3) - (severityRank[right?.severity] ?? 3)
      || Number(left?.active_at_ms ?? Number.MAX_SAFE_INTEGER) - Number(right?.active_at_ms ?? Number.MAX_SAFE_INTEGER);
    if (ranked) return ranked;
    for (const key of ["rule_id", "name", "instance_id", "summary", "evaluation_status"]) {
      const a = String(left?.[key] ?? "");
      const b = String(right?.[key] ?? "");
      if (a < b) return -1;
      if (a > b) return 1;
    }
    return 0;
  });
}

function renderPolicyPreview(preview) {
  if (!preview) return `<div class="muted">Run Review synthetic preview after the candidate is checked.</div>`;
  if (preview.valid === false || preview.errors?.length) return `<div class="error-box" role="alert">${(preview.errors || ["Policy simulation failed"]).map(escapeHtml).join("<br>")}</div>`;
  const alerts = preview.alerts || [];
  const generation = preview.candidate_generation ? `<p>Candidate generation ${escapeHtml(preview.candidate_generation)}</p>` : "";
  const generalWarnings = (preview.warnings || []).map((warning) => `<li>${escapeHtml(formatValue(warning))}</li>`).join("");
  if (!alerts.length) return `<div class="ok">Preview is valid. No current or synthetic Alerts were supplied.</div>${generation}${generalWarnings ? `<h3>Warnings</h3><ul class="attention">${generalWarnings}</ul>` : ""}`;
  return `${generation}${generalWarnings ? `<h3>Warnings</h3><ul class="attention">${generalWarnings}</ul>` : ""}<div class="policy-results">${alerts.map((item, index) => {
    const labels = Object.entries(item.labels || {}).map(([key, value]) => `<span><strong>${escapeHtml(key)}</strong>=${escapeHtml(value)}</span>`).join("");
    const routes = (item.routes || []).map((route) => `<div class="policy-route"><strong>${escapeHtml(route.route_id || "route")} &rarr; ${escapeHtml(route.receiver || "no receiver")}</strong><span>Group keys: ${escapeHtml((route.group_by || []).join(", ") || "none")}</span><span>Group key: ${escapeHtml(formatValue(route.group_key ?? "none"))}</span>${route.suppression ? `<span class="attention">Suppression: ${escapeHtml(formatValue(route.suppression))}</span>` : `<span>Suppression: none</span>`}</div>`).join("") || `<div class="muted">No routes matched.</div>`;
    const fanout = (item.fanout || []).map((entry) => `<li><strong>${escapeHtml(entry.receiver || "receiver")}</strong> via ${escapeHtml(formatValue(entry.destination || "unknown destination"))}</li>`).join("") || `<li>No Receiver destinations.</li>`;
    const warnings = (item.warnings || []).map((warning) => `<li>${escapeHtml(formatValue(warning))}</li>`).join("");
    return `<article class="policy-result"><h3>${item.source === "current" ? "Current" : "Synthetic"} Alert ${index + 1}</h3><div class="policy-labels">${labels || `<span>No labels</span>`}</div><h3>Routes</h3>${routes}<h3>Fanout</h3><ul>${fanout}</ul><h3>Warnings</h3>${warnings ? `<ul class="attention">${warnings}</ul>` : `<p>None</p>`}</article>`;
  }).join("")}</div>`;
}
