function classifyRulePhase(rule) {
  if (rule.enabled === false || rule.paused) return { section: "disabled", text: rule.paused ? "Paused" : "Disabled" };
  if (rule.error || rule.blocked_by?.length || rule.drift || rule.projectionIssue) return { section: "attention", text: rule.drift ? "Needs alignment" : rule.blocked_by?.length ? "Blocked" : "Needs attention" };
  if (rule.statusKnown === false) return { section: "waiting", text: "Live status not reported yet" };
  if (rule.active || rule.active_intent_count || ["active", "held", "lingering"].includes(rule.phase)) return { section: "active", text: rule.phase === "held" || rule.phase === "lingering" ? "Keeping desired state" : "Active now" };
  if (rule.phase === "pending" || rule.for_remaining_ms != null) return { section: "waiting", text: "Waiting for conditions to settle" };
  return { section: "waiting", text: "Waiting for its situation" };
}

function describeCondition(rule) {
  if (rule?.presentation) return rule.presentation.condition;
  const form = rule?.form || rule;
  const conditions = form?.conditions || [];
  if (!conditions.length) return "Whenever this Rule is enabled";
  const joiner = form.conditionMode === "any" ? " or " : " and ";
  return conditions.map((item) => `${item.entity} ${item.operator === "is" ? "is" : item.operator} ${item.value}`).join(joiner);
}

function describeIntent(rule) {
  if (rule?.presentation) return rule.presentation.output;
  const intents = rule?.form?.intents || rule?.intents || [];
  if (!intents.length && rule?.form?.alert) return `assert Alert ${rule.form.alert.name || "output"}`;
  if (!intents.length) return "run its Effects";
  return intents.map((intent) => `${intent.target} should ${intent.fields.map((field) => `${field.name} ${field.operator === "value" ? "be" : field.operator} ${field.value}`).join(" and ")}`).join("; ");
}

function describeRule(rule) {
  return `${describeCondition(rule)} → ${describeIntent(rule)}.`;
}

function readableScalar(value) {
  return value === true ? "on" : value === false ? "off" : value != null && typeof value === "object" ? JSON.stringify(value) : String(value ?? "unknown");
}

function describeConditionTree(value) {
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "Always while enabled" : "Never";
  if (Array.isArray(value)) return value.map(describeConditionTree).join(" AND ");
  if (!value || typeof value !== "object") return "Condition unavailable — view source";
  return Object.entries(value).map(([key, child]) => {
    if (["all", "any", "none", "not"].includes(key)) {
      const parts = (Array.isArray(child) ? child : [child]).map(describeConditionTree);
      return `${["none", "not"].includes(key) ? "NOT " : ""}(${parts.join(key === "all" ? " AND " : " OR ")})`;
    }
    if (key === "for") return `for ${readableScalar(child)}`;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      const operators = {is: "is", is_not: "is not", gt: ">", gte: "≥", lt: "<", lte: "≤"};
      return Object.entries(child).map(([op, expected]) => `${key} ${operators[op] || op} ${readableScalar(expected)}`).join(" AND ");
    }
    return `${key} is ${readableScalar(child)}`;
  }).join(" AND ");
}

function rulePresentation(definition) {
  if (!definition) return {condition: "Condition not parsed — view source", output: "Outputs not parsed — view source", intents: [], evidence: []};
  const condition = definition.while ?? definition.observe ?? definition.when ?? true;
  const intents = [], outputs = [], evidence = [];
  const visit = node => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    for (const [key, value] of Object.entries(node)) {
      if (["all", "any", "none", "not"].includes(key)) visit(value);
      else if (key.includes(".")) evidence.push({entity: key, expected: readableScalar(value)});
    }
  };
  visit(condition);
  for (const emit of Array.isArray(definition.emit) ? definition.emit : definition.emit ? [definition.emit] : []) {
    if (!emit.target) continue;
    const fields = [];
    for (const operation of ["set", "cap", "floor", "offset", "multiply"]) {
      for (const [field, value] of Object.entries(emit[operation] || {})) fields.push(`${field} ${operation === "set" ? "=" : operation} ${readableScalar(value)}`);
    }
    intents.push({target: emit.target, requested: fields.join(", ") || "See source"});
  }
  for (const [target, fields] of Object.entries(definition.intent || {})) {
    if (!target.includes(".")) { outputs.push(target === "suppress" ? "Suppresses other rules" : `${target}: see source`); continue; }
    const requested = Object.entries(fields || {}).filter(([key]) => !["apply", "ttl", "manual_override_ttl", "linger", "easing"].includes(key)).map(([key, value]) => `${key} = ${readableScalar(value)}`).join(", ");
    intents.push({target, requested});
  }
  outputs.unshift(...intents.map(item => `${item.target}: ${item.requested}`));
  const alerts = Array.isArray(definition.alert) ? definition.alert : definition.alert ? [definition.alert] : [];
  outputs.push(...alerts.map(alert => `Alert: ${alert.name || "unnamed"}`));
  const effects = Array.isArray(definition.effect) ? definition.effect : definition.effect ? [definition.effect] : [];
  outputs.push(...effects.map(effect => `Effect: ${effect.service || effect.action || "see source"}`));
  return {condition: describeConditionTree(condition), output: outputs.join("; ") || "No outputs", intents, evidence};
}

function formatRemaining(ms) {
  if (ms == null) return "without a time limit";
  if (ms <= 0) return "due now";
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `in ${seconds}s`;
  if (seconds < 3600) return `in ${Math.ceil(seconds / 60)}m`;
  return `in ${Math.ceil(seconds / 3600)}h`;
}

function explainRuleStatus(rule) {
  if (rule.enabled === false) return "This rule is disabled. Enable it to let its conditions produce intentions.";
  if (rule.paused) return "This rule is paused. It will not take control while paused.";
  if (rule.error) return `Evaluation could not complete: ${formatValue(rule.error)}`;
  if (rule.blocked_by?.length) return "Another rule is blocking this rule. Open the blocking rule to understand its suppression policy.";
  if (!rule.statusKnown) return "A live evaluation has not been reported for this rule yet.";
  if (["held", "lingering"].includes(rule.phase)) return `Its original situation no longer needs to be true: Keep settings are retaining the intention${rule.hold_after?.remaining_ms != null ? `, ending ${formatRemaining(rule.hold_after.remaining_ms)}` : ""}.`;
  if (rule.for_remaining_ms != null) return `The situation must remain true for longer. Activation is expected ${formatRemaining(rule.for_remaining_ms)} if it stays true.`;
  if (rule.active || rule.active_intent_count) return "This rule is active and is producing intentions. The resolved state below includes any stronger intentions and modifiers.";
  return "The situation is not currently producing an active intention. Check the condition values below or change When.";
}

function targetExplanation(projection) {
  const runtime = projection.reconciliation || {};
  if (projection.policy_denial || runtime.policy_denial) return `A target policy prevents applying this state: ${formatValue(projection.policy_denial || runtime.policy_denial)}. Review the document Target policy.`;
  if (runtime.shadow) return "This target is in shadow mode. Intentional explains the plan but does not send it to Home Assistant.";
  if (runtime.retry) return `The last service attempt failed (${runtime.retry.failures} failure${runtime.retry.failures === 1 ? "" : "s"}). Retrying ${formatRemaining(runtime.retry.remaining_ms)}. Check the device in Home Assistant if this continues.`;
  if (projection.manual_override) {
    const manual = projection.manual_override;
    if (manual.resume === "until_vacant") return `Manual control is active until ${manual.vacancy_entity} reports vacant continuously for ${manual.vacancy_for_ms / 1000}s. Manual off also waits for retained lighting demand to end. You can resume rule control below.`;
    if (manual.resume === "activation") return "Current rule contributions are dismissed until each activation ends. A fresh ordinary activation can take over without reviving the other dismissed contributions. Resume rule control below to clear all dismissals now.";
    if (manual.owner?.authority === "hold") return `An explicit hold protects the requested fields against current and future ordinary or important rules${manual.remaining_ms == null ? " until you resume" : `, expiring ${formatRemaining(manual.remaining_ms)}`}. Protected rules can still interrupt it.`;
    if (manual.resume === "until_resumed") return "Manual control is active until you resume rule control below.";
    return `A manual override is active, expiring ${formatRemaining(manual.remaining_ms)}. Wait for expiry or resume rule control below.`;
  }
  if (projection.dismissed_rule_ids?.length) return `Some current rule contributions remain manually dismissed: ${projection.dismissed_rule_ids.join(", ")}. Fresh activations can still contribute. Use the scope's Resume automation control to clear dismissals.`;
  if (runtime.pending_drift) return "The device differs from the last applied plan. Intentional is waiting to confirm whether this is a manual change.";
  if (runtime.transition_suppressed) return "A transition is in progress. Intentional is giving the device time to reach the desired state.";
  if (projection.plan_match === "match") return "Home Assistant confirms the resolved desired state.";
  if (projection.plan_match === "mismatch") return "Home Assistant currently reports a different state. Intentional will reconcile it while the intention remains active.";
  return "Alignment is not confirmed: no complete comparable state is available. Unknown does not mean aligned.";
}

function prepareLedgerRule(rule) {
  const form = parseRuleForm(rule.block || "", rule);
  const presentation = rulePresentation(rule.definition);
  return { ...rule, form, presentation };
}

function buildRuleViewModels(rules, world, states) {
  const statuses = new Map((world.authored_rules || []).map((item) => [item.rule_id || item.id, item]));
  const records = world.desired_records || [];
  const projections = world.targets || [];
  const recordsByTarget = new Map(records.map((item) => [item.target, item]));
  const projectionsByTarget = new Map(projections.map((item) => [item.target, item]));
  return rules.map((rule) => {
    if (!rule.form || !rule.presentation) rule = prepareLedgerRule(rule);
    const { form, presentation } = rule;
    const status = statuses.get(rule.id) || {};
    const targetIds = [...new Set([...(status.targets || []), ...presentation.intents.map(item => item.target), ...form.intents.map((item) => item.target).filter(Boolean)])];
    const targets = targetIds.map((id) => {
      const candidateRecord = recordsByTarget.get(id) || {};
      const record = !candidateRecord.rule_id || candidateRecord.rule_id === rule.id ? candidateRecord : {};
      const projection = projectionsByTarget.get(id) || {};
      const actual = record.actual || projection.actual || states[id]?.state;
      const desired = projection.desired || record.desired || Object.fromEntries((form.intents.find((item) => item.target === id)?.fields || []).map((field) => [field.name, field.value]));
      const requested = presentation.intents.find(item => item.target === id)?.requested;
      return { id, title: states[id]?.attributes?.friendly_name || id, desired, actual, requested, projection, aligned: projection.plan_match === "match" };
    });
    const targetProjections = targetIds.map((id) => projectionsByTarget.get(id)).filter(Boolean);
    const projectionIssue = targetProjections.some((projection) => hasProjectionIssueForRule(projection, rule.id, status));
    const statusKnown = statuses.has(rule.id);
    const phase = classifyRulePhase({ ...rule, ...status, projectionIssue, statusKnown });
    const competing = [...new Map(targetProjections.flatMap(item => item.active_intents || item.rules || []).filter(item => item.rule_id && item.rule_id !== rule.id && !item.rule_id.startsWith(`${rule.id}:`) && !["inactive", "waiting"].includes(item.state)).map(item => [item.rule_id, item])).values()];
    return { ...rule, ...status, statusKnown, form, title: rule.reason || rule.id, reason: rule.reason || status.reason || "", group: rule.group || status.group || form.group, profile: rule.profile || status.profile || form.profile, targets, targetCount: targetIds.length, competing, history: targetProjections.flatMap((item) => item.reconciliation?.recent_history || item.recent_attempts || item.attempts || []).filter((item) => !item.rule_id || item.rule_id === rule.id).slice(0, 5), section: phase.section, phaseText: phase.text };
  });
}
