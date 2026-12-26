function renderSourceChanges(before, after) {
  const left = before.split("\n"), right = after.split("\n");
  let start = 0, end = 0;
  while (start < left.length && left[start] === right[start]) start++;
  if (start === left.length && start === right.length) return "<p>No source changes</p>";
  while (end < Math.min(left.length, right.length) - start && left.at(-1 - end) === right.at(-1 - end)) end++;
  const block = lines => escapeHtml(lines.slice(start, lines.length - end).join("\n"));
  return `<h3>Before</h3><pre>${block(left)}</pre><h3>After</h3><pre>${block(right)}</pre>`;
}

async function optionalReviewComparison(request) {
  let timeout;
  try {
    return await Promise.race([
      request,
      new Promise(resolve => { timeout = setTimeout(resolve, 1500, null); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function compareReviewModifiers(published, candidate) {
  if (!Array.isArray(published) || !Array.isArray(candidate)) return null;
  const modifiersByRule = rules => new Map(rules.filter(rule => rule.enabled !== false).map(rule => {
    const target = formatValue(rule.target);
    return [JSON.stringify([rule.id, target]), {
      id: rule.id, target,
      values: Object.fromEntries(["cap", "floor", "offset", "multiply"].flatMap(operation =>
        Object.entries(rule[operation] || {}).map(([field, value]) => [`${operation} ${field}`, value]))),
    }];
  }));
  const current = modifiersByRule(published);
  const draft = modifiersByRule(candidate);
  const groups = [];
  for (const key of new Set([...current.keys(), ...draft.keys()])) {
    const before = current.get(key);
    const after = draft.get(key);
    const changes = [];
    for (const field of new Set([...Object.keys(before?.values || {}), ...Object.keys(after?.values || {})])) {
      const from = before?.values[field];
      const to = after?.values[field];
      if (from !== to) changes.push({field, from, to});
    }
    if (changes.length) groups.push({id: (after || before).id, target: (after || before).target, changes});
  }
  return groups;
}

function compareReviewImpact(world, preview) {
  const records = world?.desired_records ?? world?.targets;
  const baselineKnown = Array.isArray(records);
  const current = new Map((baselineKnown ? records : []).filter(item => item.desired).map(item => [item.target, item.desired]));
  const projections = new Map((world?.targets || []).map(item => [item.target, item]));
  const candidate = new Map(preview.preview.map(item => [item.target, item]));
  const targets = [];
  const drift = [];
  const history = [];
  let actualUnknown = false;
  const equal = (left, right) => left === right || (
    left != null && right != null && typeof left === "object" && typeof right === "object"
    && Array.isArray(left) === Array.isArray(right)
    && Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && equal(left[key], right[key]))
  );
  if (baselineKnown) {
    for (const target of new Set([...current.keys(), ...candidate.keys()])) {
      const row = candidate.get(target);
      const projection = projections.get(target);
      const historyDependent = projection?.manual_override || projection?.rules?.some(rule =>
        rule.active_intent_count > 0 && ["held", "lingering"].includes(rule.phase));
      const omitted = [];
      const before = current.get(target) || {};
      const after = row?.desired ?? Object.fromEntries(Object.entries(row?.changes || {}).map(([key, change]) =>
        [change.field || key, change.to]));
      const changes = [];
      const mismatches = [];
      for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const from = before[field];
        const to = after[field];
        if (!equal(from, to)) {
          const modifiers = projection?.fields?.find(item => item.field === field)?.modifiers;
          const destination = to === undefined && historyDependent ? omitted : changes;
          destination.push({field, from, to, modifiers});
        } else {
          const actual = Object.values(row?.changes || {}).find(change => change.field === field)
            || row?.changes?.[field];
          if (projections.get(target)?.plan_match === "match" || !actual?.changed) continue;
          if (actual.from == null || ["unknown", "unavailable"].includes(row?.actual?.state)
              || ["unknown", "unavailable"].includes(actual.from)) {
            actualUnknown = true;
          } else {
            mismatches.push({field, from: actual.from, to});
          }
        }
      }
      if (changes.length) targets.push({
        target, changes,
        label: !current.has(target) ? "New desired target" : !row ? "Potential withdrawal" : "Desired values changed",
      });
      if (omitted.length) history.push({target, changes: omitted});
      if (mismatches.length) drift.push({target, changes: mismatches});
    }
  }
  const effects = (preview.phases || []).flatMap(phase =>
    (phase.effects || []).map(effect => ({effect, horizon: phase.horizon_ms})));
  return {baselineKnown, targets, drift, history, effects, actualUnknown};
}

function summarizePreview(result) {
  const targets = result?.preview || result?.targets || [];
  const nowChanges = targets.filter((item) => Object.values(item.changes || {}).some((change) => change?.changed === true));
  const nowTargets = new Set(nowChanges.map((item) => item.target).filter(Boolean));
  const laterTargets = new Set();
  for (const phase of result?.phases || []) {
    if (Number(phase.horizon_ms || 0) <= 0) continue;
    for (const plan of phase.service_plans || []) {
      const target = plan.target || plan.data?.entity_id || plan.data?.target?.entity_id;
      for (const id of Array.isArray(target) ? target : [target]) if (id && !nowTargets.has(id)) laterTargets.add(id);
    }
  }
  const changing = nowChanges.length + laterTargets.size;
  const effectKeys = new Set();
  for (const effect of result?.effects || []) effectKeys.add(JSON.stringify(effect));
  for (const phase of result?.phases || []) for (const effect of phase.effects || []) effectKeys.add(JSON.stringify(effect));
  const effects = effectKeys.size;
  const withdrawalEvents = result?.withdrawals || result?.reconciliation?.withdrawals || result?.events?.filter((item) => item.type === "withdrawal");
  const withdrawals = withdrawalEvents ? withdrawalEvents.length : null;
  const errors = result?.errors || [];
  const unchanged = targets.filter((item) => item.target ? !nowTargets.has(item.target) && !laterTargets.has(item.target) : !Object.values(item.changes || {}).some((change) => change?.changed === true)).length;
  const timing = nowChanges.length && laterTargets.size ? `${nowChanges.length} now, ${laterTargets.size} later` : laterTargets.size ? `${laterTargets.size} later` : nowChanges.length ? `${nowChanges.length} now` : "";
  return { changing, nowChanging: nowChanges.length, laterChanging: laterTargets.size, unchanged, effects, withdrawals, errors, headline: errors.length ? "Review found problems" : changing ? `${changing} target${changing === 1 ? "" : "s"} would change${timing ? ` (${timing})` : ""}` : "No target changes needed" };
}

function hasProjectionIssue(projection) {
  const reconciliation = projection?.reconciliation || {};
  return projection?.plan_match === "mismatch"
    || (projection?.desired != null && (projection.plan_match !== "match" || ["unknown", "unavailable"].includes(projection.actual?.state)))
    || Boolean(projection?.policy_denial || projection?.retry || projection?.drift || projection?.manual_override || reconciliation.policy_denial || reconciliation.retry || reconciliation.drift || reconciliation.manual_override);
}

function hasProjectionIssueForRule(projection, ruleId, status) {
  if (!hasProjectionIssue(projection)) return false;
  const matching = (projection?.rules || []).filter((item) => item.rule_id === ruleId || item.rule_id?.startsWith(`${ruleId}:`));
  if (matching.length) return matching.some((item) => !["inactive", "losing"].includes(item.state));
  return Boolean(status?.active || status?.active_intent_count || ["held", "lingering"].includes(status?.phase));
}

function renderRollbackReview(snapshot) {
  const generation = snapshot.generation || "";
  const source = snapshot.contents || snapshot.snapshot || snapshot.source || "";
  return `<section class="rollback-review"><h3>Rollback review</h3><p>${escapeHtml(snapshot.reason || "Saved document")} · generation ${escapeHtml(generation.slice(0, 12))}</p><pre>${escapeHtml(source || JSON.stringify(snapshot, null, 2))}</pre><button data-action="rollback-apply">Apply this rollback</button></section>`;
}
