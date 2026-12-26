function repairDependencies(inspection) {
  const dependencies = new Map();
  for (const { inputs, target, rule_id, effect_targets = [] } of inspection.inspection) {
    for (const id of [...inputs, target, ...effect_targets]) {
      if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id || "")) continue;
      if (!dependencies.has(id)) dependencies.set(id, { rules: new Set(), output: false });
      const entry = dependencies.get(id);
      entry.rules.add(rule_id);
      entry.output ||= id === target;
    }
  }
  return dependencies;
}

function repairState(hass, id) {
  if (!hass?.states) return "";
  const entity = hass.states[id];
  if (!entity) return hass.entities?.[id] ? "Registered · state not visible" : "Entity not visible";
  return entity.state === "unavailable" ? "Unavailable" : "";
}

function repairCandidates(hass, id, spans, dependencies, dynamicTargets) {
  if (dynamicTargets || !Array.isArray(spans) || !spans.length) return [];
  const domain = id.split(".")[0];
  const brightness = spans.some(span => span.fields.some(field => field.startsWith("brightness")));
  return Object.entries(hass?.states || {}).filter(([candidate, state]) =>
    candidate.startsWith(`${domain}.`) && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(candidate)
    && candidate !== id && !dependencies.has(candidate)
    && ["on", "off"].includes(state.state)
    && (!brightness || state.attributes?.supported_color_modes?.some(
      mode => ["brightness", "color_temp", "hs", "xy", "rgb", "rgbw", "rgbww", "white"].includes(mode)
    ))
  ).map(([candidate]) => candidate).sort();
}

function summarizeRepairEvidence(events, target, since, until) {
  if (!Array.isArray(events)) throw new Error("Invalid decision history");
  const recent = events.slice(0, 50).filter(event => event?.target === target &&
    Number.isInteger(event.timestamp_ms) && event.timestamp_ms >= since && event.timestamp_ms <= until);
  const failures = recent.filter(event => event.kind === "service_failed").length;
  const changes = recent.filter(event => event.kind === "cause_changed");
  const providers = changes.sort((a, b) => a.timestamp_ms - b.timestamp_ms)
    .map(event => event.source === "rule" ? event.rule_id : null);
  const contention = providers.some((provider, i) => provider && providers[i + 1]
    && provider !== providers[i + 1] && provider === providers[i + 2]);
  return [
    failures ? `${failures} recorded service failure${failures === 1 ? "" : "s"}` : "",
    changes.length >= 3 ? `${changes.length} recorded control changes` : "",
    contention ? "Possible contention between Intentional rules" : "",
    ...(events.length >= 50 ? ["50-event limit reached"] : []),
  ].filter(Boolean).join(" · ") || "No recurring control changes or service failures in this sample.";
}

function inspectionRows(result, world, states) {
  const rows = [];
  const add = (type, label, text) => rows.push({ type, label, text });
  const declared = new Map();
  const authoredIds = new Map(result.inspection.map(rule => [rule.id, rule.rule_id]));
  const liveTargets = new Map((world?.authored_rules || []).map(rule => [rule.rule_id, rule.targets || []]));
  for (const rule of result.inspection) {
    if (!declared.has(rule.rule_id)) declared.set(rule.rule_id, []);
    declared.get(rule.rule_id).push(rule);
  }
  for (const [id, rules] of declared) {
    const inputs = [...new Set(rules.flatMap(rule => rule.inputs))].sort();
    const targets = [...new Set(rules.map(rule => rule.target).filter(Boolean))].sort();
    const observed = (liveTargets.get(id) || []).filter(target => !targets.includes(target));
    const outputs = [
      ...targets,
      ...(rules.some(rule => rule.dynamic_targets) ? ["dynamic targets"] : []),
      ...(observed.length ? [`runtime targets: ${observed.join(", ")}`] : []),
    ];
    const sources = [...inputs, ...(rules.some(rule => rule.dynamic_inputs) ? ["dynamic inputs"] : [])];
    const enabled = rules.some(rule => rule.enabled) ? "" : " (disabled)";
    add("dependencies", "Dependencies", `${sources.join(", ") || "No static inputs"} → ${id}${enabled} → ${outputs.join(", ") || "No durable targets"}`);
    for (const entity of new Set([...inputs, ...targets])) {
      if (states && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(entity) && !Object.hasOwn(states, entity)) {
        add("references", "State not visible", `${entity} · ${id}`);
      }
    }
    for (const rule of rules) {
      for (const { target, operation, fields } of rule.modifiers) {
        add("modifiers", "Modifier", `${id} · ${target || "dynamic targets"} · ${operation} ${fields.join(", ")}`);
      }
    }
  }
  const describeWriter = item => authoredIds.get(item.rule_id) || item.rule_id || item.authority;
  for (const target of world?.targets || []) {
    for (const field of target.fields || []) {
      if (!field.provider || !field.losing_providers?.length) continue;
      const provider = describeWriter(field.provider);
      const shadowed = field.losing_providers.map(describeWriter);
      add("observed", "Observed shadowing", `${target.target}.${field.field} · ${provider} provides the field · shadowed: ${shadowed.join(", ")}`);
    }
  }
  for (const finding of result.errors || []) add("references", "Validation error", finding.message);
  for (const warning of result.warnings || []) {
    const certainty = warning.certainty || (warning.code === "contradictory_floor_cap" ? "possible" : "advisory");
    const label = { definite: "Definite", possible: "Possible", advisory: "Warning" }[certainty];
    const detail = warning.code === "same_target_field_shadowing" ? " write overlap" : "";
    const ids = warning.rule_ids || (warning.rule_id ? [warning.rule_id] : []);
    const context = [warning.target, ...ids].filter(value => value && !warning.message.includes(value));
    add(certainty, label + detail, [warning.message, ...context].join(" · "));
  }
  return rows;
}
