function parseRuleForm(block, apiRule) {
  const definition = apiRule?.definition;
  if (definition) block = normalizeEditorMetadata(block, definition);
  const form = EMPTY_RULE();
  form.id = stripQuotes(String(block || "").match(/^\s*-\s+id:\s*(.+?)\s*$/m)?.[1] || "") || apiRule?.id || "";
  const enabled = extractScalar(block, "enabled");
  form.enabled = enabled === "" ? apiRule?.enabled !== false : !["false", "False", "off", "0"].includes(enabled);
  form.reason = extractScalar(block, "reason") || "";
  form.labels = extractInlineList(block, "labels").join(", ");
  form.group = extractScalar(block, "group") || "";
  form.profile = extractScalar(block, "profile") || "";
  form.notes = extractScalar(block, "notes") || "";
  form.authority = extractScalar(block, "authority") || "automation";
  form.confidence = extractScalar(block, "confidence") || "1.0";
  form.after = extractScalar(block, "after") || "";
  let parsedConditions = parseConditions(sectionLines(block, "while"));
  if (!parsedConditions.conditions.length) parsedConditions = parseConditions(sectionLines(block, "observe"));
  form.conditionMode = parsedConditions.mode;
  form.conditions = parsedConditions.conditions;
  if (!form.conditions.length && apiRule?.when) form.conditions = [{ entity: apiRule.when.split(/\s+/)[0] || "", operator: "is", value: "on" }];
  const holdLines = sectionLines(block, "hold");
  if (holdLines.some((line) => /^\s{4}after:/.test(line))) { form.holdMode = "after"; form.holdAfter = extractIndentedScalar(holdLines, "after"); }
  if (holdLines.some((line) => /^\s{4}until:/.test(line))) { form.holdMode = "until_for"; form.holdFor = extractIndentedScalar(holdLines, "for"); const cond = parseConditionSection(nestedSectionLines(holdLines, "until"))[0]; if (cond) Object.assign(form, { holdEntity: cond.entity, holdOperator: cond.operator, holdValue: cond.value }); }
  if (holdLines.some((line) => /^\s{4}while:/.test(line))) { form.holdMode = "while_after"; form.holdAfter = extractIndentedScalar(holdLines, "after"); const cond = parseConditionSection(nestedSectionLines(holdLines, "while"))[0]; if (cond) Object.assign(form, { holdEntity: cond.entity, holdOperator: cond.operator, holdValue: cond.value }); }
  form.intents = parseIntentSection(sectionLines(block, "intent"), apiRule);
  if (!form.intents.length) form.intents = [{ target: apiRule?.target || "", fields: objectToFields(apiRule?.set || {}), transitionAssert: "", transitionChange: "", transitionWithdraw: "", ttl: "", manualOverrideTtl: "", linger: "", easing: "linear" }];
  form.effects = parseEffects(block, apiRule);
  const alerts = parseAlertSections(sectionLines(block, "alert"));
  form.alert = alerts[0] || null;
  form.alerts = alerts.slice(1);
  if (definition) {
    for (const key of ["reason", "notes", "group", "profile"]) form[key] = String(definition[key] ?? "");
    form.labels = Array.isArray(definition.labels) ? definition.labels.join(", ") : "";
    const observation = definition.while ?? definition.observe;
    if (observation && typeof observation === "object") {
      const group = Object.keys(observation).find(key => ["all", "any", "none", "not"].includes(key));
      const nodes = group ? (Array.isArray(observation[group]) ? observation[group] : [observation[group]]) : [observation];
      form.conditionMode = group || "all";
      form.conditions = nodes.flatMap(node => Object.entries(node).filter(([entity]) => entity.includes(".")).flatMap(([entity, expected]) => expected && typeof expected === "object" ? Object.entries(expected).map(([operator, value]) => ({entity, operator, value: readableScalar(value)})) : [{entity, operator: "is", value: readableScalar(expected)}]));
    }
    const holdCondition = definition.hold?.until ?? definition.hold?.while;
    if (holdCondition && typeof holdCondition === "object") {
      const entry = Object.entries(holdCondition).find(([key]) => key.includes("."));
      if (entry) {
        form.holdEntity = entry[0];
        const expected = entry[1];
        const pair = expected && typeof expected === "object" ? Object.entries(expected)[0] : ["is", expected];
        form.holdOperator = pair[0]; form.holdValue = readableScalar(pair[1]);
      }
    }
    for (const intent of form.intents) for (const field of intent.fields) {
      const authored = definition.intent?.[intent.target]?.[field.name];
      const value = authored && typeof authored === "object" ? authored[field.operator] : authored;
      if (["boolean", "string", "number"].includes(typeof value)) {
        field.valueType = typeof value;
        field.value = typeof value === "boolean" && field.name === "state" ? readableScalar(value) : String(value);
      }
    }
  }
  return form;
}

function parseDocumentRuleSummaries(contents, normalizedRules = []) {
  const normalizedById = new Map();
  for (const rule of normalizedRules || []) {
    const id = rule.id || rule.rule_id;
    normalizedById.set(id, {...normalizedById.get(id), ...rule});
  }
  return extractRuleBlocks(contents).map(({ id, block }) => {
    const normalized = normalizedById.get(id) || {};
    const intents = parseIntentSection(sectionLines(block, "intent"), null);
    const enabled = extractScalar(block, "enabled");
    return {
      ...normalized,
      id,
      block,
      enabled: enabled === "" ? normalized.enabled !== false : !["false", "False", "off", "0"].includes(enabled),
      reason: normalized.definition?.reason || normalized.reason || extractScalar(block, "reason") || "",
      target: intents.length === 1 ? intents[0].target : extractNestedScalar(block, "emit", "target") || normalized.target || "",
      count: Math.max(1, intents.length || (normalized.target ? 1 : 0)),
    };
  });
}

function stringifyRule(form) {
  const lines = [`- id: ${yamlScalar(form.id.trim())}`];
  if (form.enabled === false) lines.push("  enabled: false");
  if (form.labels.trim()) lines.push(`  labels: [${form.labels.split(",").map((item) => yamlScalar(item.trim())).filter(Boolean).join(", ")}]`);
  for (const key of ["group", "profile", "authority", "confidence", "reason", "notes"]) {
    const value = String(form[key] ?? "").trim();
    if (value && !(key === "authority" && value === "automation") && !(key === "confidence" && value === "1.0")) lines.push(`  ${key}: ${yamlScalar(value)}`);
  }
  writeConditions(lines, "while", form.conditionMode, form.conditions, 2);
  if (form.after.trim()) lines.push(`  after: ${yamlScalar(form.after.trim())}`);
  writeHold(lines, form);
  writeAlerts(lines, [form.alert, ...(form.alerts || [])].filter(Boolean));
  writeIntents(lines, form.intents);
  writeEffects(lines, form.effects);
  return `${lines.join("\n")}\n`;
}

function emptyAlertForm() {
  return { name: "", severity: "warning", summary: "", description: "", mode: "state", for: "", resolveAfter: "", staleAfter: "2m", labels: "", escalations: [] };
}

function parseAlertSection(lines) {
  if (!lines.length) return null;
  const alert = emptyAlertForm();
  const text = lines.join("\n");
  const scalar = (key) => stripQuotes(text.match(new RegExp(`^\\s{4}${key}:\\s*(.+?)\\s*$`, "m"))?.[1] || "");
  alert.name = scalar("name");
  alert.severity = scalar("severity") || "warning";
  alert.for = scalar("for");
  alert.resolveAfter = scalar("resolve_after");
  alert.staleAfter = scalar("stale_after") || "2m";
  alert.mode = alert.resolveAfter ? "pulse" : "state";
  alert.summary = stripQuotes(text.match(/^\s{6}summary:\s*(.+?)\s*$/m)?.[1] || "");
  alert.description = stripQuotes(text.match(/^\s{6}description:\s*(.+?)\s*$/m)?.[1] || "");
  const labels = text.match(/^\s{4}labels:\s*\{([^\n]*)\}\s*$/m)?.[1] || "";
  alert.labels = splitFlowItems(labels).map((item) => {
    const separator = item.indexOf(":");
    return separator < 0 ? item : `${stripQuotes(item.slice(0, separator))}=${stripQuotes(item.slice(separator + 1))}`;
  }).filter(Boolean).join(", ");
  alert.escalations = [...text.matchAll(/^\s{6}-\s*\{\s*after:\s*([^,}]+),\s*severity:\s*([^,}]+)\s*\}\s*$/gm)].map((match) => ({ after: stripQuotes(match[1]), severity: stripQuotes(match[2]) }));
  return alert;
}

function parseAlertSections(lines) {
  if (!lines.length) return [];
  if (!lines.some((line) => /^\s{4}-\s+/.test(line))) return [parseAlertSection(lines)].filter(Boolean);
  const sections = [];
  let current = [];
  for (const line of lines) {
    if (/^\s{4}-\s+/.test(line)) {
      if (current.length) sections.push(current);
      current = [line.replace(/^\s{4}-\s+/, "    ")];
    } else if (current.length) {
      current.push(line.replace(/^  /, ""));
    }
  }
  if (current.length) sections.push(current);
  return sections.map(parseAlertSection).filter(Boolean);
}

function writeAlerts(lines, alerts) {
  if (!alerts.length) return;
  if (alerts.length === 1) {
    writeAlert(lines, alerts[0]);
    return;
  }
  lines.push("  alert:");
  for (const alert of alerts) {
    const single = [];
    writeAlert(single, alert);
    const body = single.slice(1);
    body.forEach((line, index) => {
      lines.push(index === 0 ? line.replace(/^    /, "    - ") : `  ${line}`);
    });
  }
}

function writeAlert(lines, alert) {
  if (!alert) return;
  lines.push("  alert:", `    name: ${yamlScalar(alert.name)}`, `    severity: ${yamlScalar(alert.severity)}`, "    annotations:", `      summary: ${yamlScalar(alert.summary)}`);
  if (alert.description.trim()) lines.push(`      description: ${yamlScalar(alert.description.trim())}`);
  if (alert.mode === "pulse" && alert.resolveAfter.trim()) lines.push(`    resolve_after: ${yamlScalar(alert.resolveAfter.trim())}`);
  if (alert.mode !== "pulse" && alert.for.trim()) lines.push(`    for: ${yamlScalar(alert.for.trim())}`);
  if (alert.staleAfter.trim() && alert.staleAfter.trim() !== "2m") lines.push(`    stale_after: ${yamlScalar(alert.staleAfter.trim())}`);
  const labels = parseAlertLabels(alert.labels);
  if (labels && labels.length) lines.push(`    labels: {${labels.map(([key, value]) => `${yamlScalar(key)}: ${yamlScalar(value)}`).join(", ")}}`);
  const escalations = alert.escalations.filter((step) => step.after.trim());
  if (escalations.length) {
    lines.push("    escalations:");
    for (const step of escalations) lines.push(`      - {after: ${yamlScalar(step.after.trim())}, severity: ${yamlScalar(step.severity)}}`);
  }
}

function parseAlertLabels(value) {
  if (!String(value || "").trim()) return [];
  const labels = [];
  for (const item of String(value).split(",")) {
    const separator = item.indexOf("=");
    const key = item.slice(0, separator).trim();
    const labelValue = item.slice(separator + 1).trim();
    if (separator < 1 || !key || !labelValue || !/^[A-Za-z_][\w.-]*$/.test(key)) return null;
    labels.push([key, labelValue]);
  }
  return labels;
}

function splitFlowItems(value) {
  const items = [];
  let quote = "";
  let current = "";
  for (const character of String(value || "")) {
    if (!quote && (character === "'" || character === '"')) quote = character;
    else if (character === quote) quote = "";
    if (character === "," && !quote) { items.push(current.trim()); current = ""; } else current += character;
  }
  if (current.trim()) items.push(current.trim());
  return items;
}

function writeConditions(lines, key, mode, conditions, indent) {
  const usable = conditions.filter((condition) => condition.entity.trim());
  if (!usable.length) return;
  const pad = " ".repeat(indent);
  lines.push(`${pad}${key}:`);
  if (mode === "all") {
    for (const condition of usable) writeCondition(lines, condition, indent + 2);
    return;
  }
  lines.push(`${pad}  ${mode}:`);
  for (const condition of usable.slice(0, mode === "not" ? 1 : usable.length)) {
    const child = [];
    writeCondition(child, condition, 0);
    lines.push(`${pad}    - ${child[0].trim()}`);
    for (const extra of child.slice(1)) lines.push(`${pad}      ${extra.trim()}`);
  }
}

function writeCondition(lines, condition, indent) {
  const pad = " ".repeat(indent);
  const entity = condition.entity.trim();
  const op = condition.operator || "is";
  const value = /^(input_select|select)\./.test(entity) && op === "is"
    ? JSON.stringify(condition.value) : yamlScalar(condition.value);
  if (op === "is") lines.push(`${pad}${entity}: ${value}`);
  else lines.push(`${pad}${entity}:`, `${pad}  ${op}: ${value}`);
}

function writeHold(lines, form) {
  if (form.holdMode === "none") return;
  lines.push("  hold:");
  if (form.holdMode === "after") { if (form.holdAfter.trim()) lines.push(`    after: ${yamlScalar(form.holdAfter.trim())}`); return; }
  const key = form.holdMode === "until_for" ? "until" : "while";
  lines.push(`    ${key}:`);
  writeCondition(lines, { entity: form.holdEntity, operator: form.holdOperator, value: form.holdValue }, 6);
  if (form.holdMode === "until_for" && form.holdFor.trim()) lines.push(`      for: ${yamlScalar(form.holdFor.trim())}`);
  if (form.holdMode === "while_after" && form.holdAfter.trim()) lines.push(`    after: ${yamlScalar(form.holdAfter.trim())}`);
}

function writeIntents(lines, intents) {
  const usable = intents.filter((intent) => intent.target.trim());
  if (!usable.length) return;
  lines.push("  intent:");
  for (const intent of usable) {
    lines.push(`    ${intent.target.trim()}:`);
    for (const field of intent.fields.filter((item) => item.name.trim())) {
      const op = field.operator || "value";
      const value = field.valueType === "boolean" && /^(true|false|on|off)$/.test(field.value) ? ["true", "on"].includes(field.value) : field.value;
      const scalar = field.valueType === "string" ? JSON.stringify(value) : yamlScalar(value);
      if (op === "value") lines.push(`      ${field.name.trim()}: ${scalar}`);
      else lines.push(`      ${field.name.trim()}:`, `        ${op}: ${scalar}`);
    }
    if (intent.ttl.trim()) lines.push(`      ttl: ${yamlScalar(intent.ttl.trim())}`);
    if (intent.manualOverrideTtl.trim()) lines.push(`      manual_override_ttl: ${yamlScalar(intent.manualOverrideTtl.trim())}`);
    if (intent.easing.trim() && intent.easing.trim() !== "linear") lines.push(`      easing: ${yamlScalar(intent.easing.trim())}`);
    if (intent.transitionAssert.trim() || intent.transitionChange.trim() || intent.transitionWithdraw.trim()) {
      lines.push("      apply:", "        transition:");
      if (intent.transitionAssert.trim()) lines.push(`          assert: ${yamlScalar(intent.transitionAssert.trim())}`);
      if (intent.transitionChange.trim()) lines.push(`          change: ${yamlScalar(intent.transitionChange.trim())}`);
      if (intent.transitionWithdraw.trim()) lines.push(`          withdraw: ${yamlScalar(intent.transitionWithdraw.trim())}`);
    }
  }
}

function writeEffects(lines, effects) {
  const usable = effects.filter((effect) => effect.service.trim());
  if (!usable.length) return;
  lines.push("  effect:");
  for (const effect of usable) {
    const prefix = usable.length > 1 ? "    -" : "   ";
    lines.push(`${prefix} service: ${yamlScalar(effect.service.trim())}`);
    for (const key of ["target", "data"]) {
      if (!effect[key].trim()) continue;
      const value = JSON.parse(effect[key]);
      if (!Array.isArray(value) && value !== null && typeof value === "object" && !Object.keys(value).length) continue;
      lines.push(`${usable.length > 1 ? "      " : "    "}${key}:`);
      writeYamlValue(lines, value, usable.length > 1 ? 8 : 6);
    }
  }
}

function containsNonFiniteNumber(value) {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(containsNonFiniteNumber);
  if (value !== null && typeof value === "object") return Object.values(value).some(containsNonFiniteNumber);
  return false;
}

function writeYamlValue(lines, value, indent) {
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item !== null && typeof item === "object") {
        lines.push(`${pad}-`);
        writeYamlValue(lines, item, indent + 2);
      } else lines.push(`${pad}- ${yamlScalar(item)}`);
    }
    return;
  }
  for (const [key, nested] of Object.entries(value || {})) {
    if (nested !== null && typeof nested === "object") {
      lines.push(`${pad}${key}:`);
      writeYamlValue(lines, nested, indent + 2);
    } else lines.push(`${pad}${key}: ${yamlScalar(nested)}`);
  }
}

function parseConditions(lines) {
  const compound = lines.find((line) => /^\s{4}(all|any|none|not):\s*$/.test(line));
  const mode = compound ? compound.trim().slice(0, -1) : "all";
  return { mode, conditions: parseConditionSection(lines, Boolean(compound)) };
}

function parseConditionSection(lines, compound = false) {
  const conditions = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = compound ? lines[index].replace(/^\s{6}-\s*/, "    ").replace(/^\s{10}/, "      ") : lines[index];
    const nextLine = compound ? (lines[index + 1] || "").replace(/^\s{10}/, "      ") : lines[index + 1];
    const scalar = line.match(/^\s{4}([\w.-]+\.[\w.-]+):\s*(.+?)\s*$/);
    if (scalar) { conditions.push({ entity: scalar[1], operator: "is", value: stripQuotes(scalar[2]) }); continue; }
    const object = line.match(/^\s{4}([\w.-]+\.[\w.-]+):\s*$/);
    const op = nextLine?.match(/^\s{6}(\w+):\s*(.+?)\s*$/);
    if (object && op) { conditions.push({ entity: object[1], operator: op[1], value: stripQuotes(op[2]) }); index += 1; }
  }
  return conditions;
}

function parseIntentSection(lines, apiRule) {
  const intents = [];
  let current = null;
  for (let index = 0; index < lines.length; index += 1) {
    const target = lines[index].match(/^\s{4}([\w.-]+\.[\w.-]+):\s*$/);
    if (target) { current = { target: target[1], fields: [], transitionAssert: "", transitionChange: "", transitionWithdraw: "", ttl: "", manualOverrideTtl: "", linger: "", easing: "linear" }; intents.push(current); continue; }
    if (!current) continue;
    const scalar = lines[index].match(/^\s{6}([\w_]+):\s*(.+?)\s*$/);
    if (scalar && !["ttl", "manual_override_ttl", "linger", "easing"].includes(scalar[1])) current.fields.push(parseIntentField(scalar[1], "value", scalar[2]));
    if (scalar && ["ttl", "easing"].includes(scalar[1])) current[scalar[1]] = stripQuotes(scalar[2]);
    if (scalar && scalar[1] === "manual_override_ttl") current.manualOverrideTtl = stripQuotes(scalar[2]);
    const object = lines[index].match(/^\s{6}([\w_]+):\s*$/);
    const op = lines[index + 1]?.match(/^\s{8}(value|min|max|offset|multiply):\s*(.+?)\s*$/);
    if (object && op) { current.fields.push(parseIntentField(object[1], op[1], op[2])); index += 1; }
    const trans = lines[index].match(/^\s{10}(assert|change|withdraw):\s*(.+?)\s*$/);
    if (trans) current[`transition${capitalize(trans[1])}`] = stripQuotes(trans[2]);
  }
  if (!intents.length && apiRule?.target) intents.push({ target: apiRule.target, fields: objectToFields(apiRule.set || {}), transitionAssert: "", transitionChange: "", transitionWithdraw: "", ttl: "", manualOverrideTtl: "", linger: "", easing: "linear" });
  return intents;
}

function parseIntentField(name, operator, raw) {
  const field = { name, operator, value: stripQuotes(raw) };
  if (raw.startsWith('"') && raw.endsWith('"')) {
    field.valueType = "string";
    try { field.value = JSON.parse(raw); } catch { /* YAML supports additional escape sequences. */ }
  } else if (raw.startsWith("'") && raw.endsWith("'")) {
    field.valueType = "string";
    field.value = field.value.replaceAll("''", "'");
  } else if (/^(?:true|false|yes|no|on|off)$/i.test(raw)) {
    field.valueType = "boolean";
    const value = /^(?:true|yes|on)$/i.test(raw);
    field.value = name === "state" ? readableScalar(value) : String(value);
  } else if (name === "option" && /^[A-Za-z_][\w -]*$/.test(raw) && !/^null$/i.test(raw)) {
    field.valueType = "string";
  }
  return field;
}

function parseEffects(_block, apiRule) {
  return (apiRule?.effects || []).map((effect) => ({ service: `${effect.domain}.${effect.service}`, target: JSON.stringify(effect.target || {}, null, 2), data: JSON.stringify(effect.data || {}, null, 2) }));
}

function normalizeEditorMetadata(block, definition) {
  // Only metadata supported by the form is normalized. All semantic syntax
  // still passes the conservative compatibility guard below.
  const lines = String(block).split("\n"), result = [];
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(/^  (labels|reason|notes|group|profile):/);
    if (!match || !(match[1] in definition)) { result.push(lines[index]); continue; }
    result.push(`  ${match[1]}: ${JSON.stringify(definition[match[1]])}`);
    while (index + 1 < lines.length && !/^  [\w.-]+:|^-\s+id:/.test(lines[index + 1])) index++;
  }
  return result.join("\n");
}

function visualModeError(block, definition) {
  if (definition && !["while", "observe", "intent", "emit", "effect", "alert"].some(key => key in definition)) definition = null;
  if (definition) {
    const blockScalar = String(block).match(/^  ([\w.-]+):\s*[>|]/m);
    if (blockScalar) return `Visual mode is unavailable to prevent data loss: block scalar '${blockScalar[1]}' metadata needs YAML editing.`;
    const nestedLogic = (node, depth = 0) => node && typeof node === "object" && Object.entries(node).some(([key, value]) => ["all", "any", "none", "not"].includes(key) ? depth > 0 || nestedLogic(value, depth + 1) : nestedLogic(value, depth));
    if (nestedLogic(definition.while ?? definition.observe)) return "Visual mode cannot safely edit nested conditions. Edit YAML to preserve their grouping.";
    const observation = definition.while ?? definition.observe;
    if (observation == null || typeof observation !== "object" || Array.isArray(observation)) return "Visual mode needs structured conditions. Edit YAML to preserve this expression.";
    const group = Object.keys(observation).find(key => ["all", "any", "none", "not"].includes(key));
    const nodes = group ? (Array.isArray(observation[group]) ? observation[group] : [observation[group]]) : [observation];
    const entities = nodes.flatMap(node => Object.keys(node));
    if (group && Object.keys(observation).length !== 1 || group && group !== "all" && nodes.some(node => Object.keys(node).length !== 1) || group === "not" && entities.length !== 1 || (!group || group === "all") && new Set(entities).size !== entities.length) return "Visual mode cannot preserve this condition grouping. Edit YAML instead.";
    if (nodes.some(node => Object.entries(node).some(([key, value]) => !key.includes(".") || value && typeof value === "object" && (Array.isArray(value) || Object.keys(value).length !== 1)))) return "Visual mode cannot preserve compound conditions. Edit YAML instead.";
    if (Array.isArray(definition.labels) && definition.labels.some(label => String(label).includes(","))) return "Visual mode cannot represent labels containing commas. Edit YAML to preserve them.";
    block = normalizeEditorMetadata(block, definition);
  }
  const supportedTopLevel = new Set(["id", "enabled", "reason", "labels", "group", "profile", "notes", "authority", "confidence", "while", "observe", "after", "hold", "intent", "effect", "alert"]);
  const holdError = holdVisualModeError(block, definition?.hold);
  if (holdError) return holdError;
  if (definition) {
    const unsupported = Object.keys(definition).find(key => !supportedTopLevel.has(key));
    if (unsupported) return `Visual mode cannot safely edit the unsupported '${unsupported}' field.`;
    if (definition.hold && (typeof definition.hold !== "object" || Object.keys(definition.hold).some(key => !["after", "until", "while"].includes(key)))) return "Visual mode cannot preserve these Keep settings. Edit YAML instead.";
    const holdCondition = definition.hold?.until ?? definition.hold?.while;
    if (holdCondition && (typeof holdCondition !== "object" || Object.keys(holdCondition).filter(key => key !== "for").length !== 1 || Object.entries(holdCondition).some(([key, value]) => key !== "for" && (!key.includes(".") || value && typeof value === "object" && Object.keys(value).length !== 1)))) return "Visual mode cannot preserve compound Keep conditions. Edit YAML instead.";
  }
  for (const line of String(block || "").split("\n")) {
    const key = line.match(/^  ([\w.-]+):/);
    if (key && !supportedTopLevel.has(key[1])) return `Visual mode cannot safely edit the unsupported '${key[1]}' field.`;
  }
  if (/^\s{2}hold:\s*\{[^\n}]*\buse\s*:/m.test(block) || /^\s{4}use:\s*\S+/m.test(block)) return "Visual mode is unavailable to prevent data loss: retention profile references are not represented by the visual editor. Edit this rule as YAML.";
  if (/^\s+time_window:\s*(?:\{|$)/m.test(block) || /^\s+-?\s*window:\s*\S+/m.test(block)) return "Visual mode is unavailable to prevent data loss: named time windows are not represented by the visual editor. Edit this rule as YAML.";
  if (/^\s{4}power:\s*(?:\{|$)/m.test(block)) return "Visual mode is unavailable to prevent data loss: semantic power observations are not represented by the visual editor. Edit this rule as YAML.";
  if (/^  labels:\s*(?:#.*)?$/m.test(block)) return "Visual mode is unavailable to prevent data loss: block-style 'labels' are not represented by the visual editor. Edit this rule as YAML.";
  if (/^  alert:[ \t]*\S+/m.test(block)) return "Visual mode is unavailable to prevent data loss: inline Alert mappings are not represented by the visual editor. Edit this rule as YAML.";
  if (inlineLabelsContainQuotedComma(block)) return "Visual mode is unavailable to prevent data loss: inline 'labels' containing commas cannot be represented by the comma-separated visual editor. Edit this rule as YAML.";
  const blockScalar = String(block || "").match(/^  ([\w.-]+):\s*[>|](?:[1-9]?[-+]?|[-+]?[1-9]?)?\s*(?:#.*)?$/m);
  if (blockScalar) return `Visual mode is unavailable to prevent data loss: block scalar '${blockScalar[1]}' metadata is not represented by the visual editor. Edit this rule as YAML.`;
  if (/[&*][A-Za-z0-9_-]+|(^|\s)<<:\s/m.test(block)) return "Visual mode cannot safely edit YAML anchors, aliases, or merge keys.";
  const observationLines = [...sectionLines(block, "while"), ...sectionLines(block, "observe")];
  if (observationLines.some((line) => /^\s{4}for:\s/.test(line)) || observationLines.some((line) => /^\s{6}-?\s*(all|any|none|not):\s*$|^\s{4,}-\s+(all|any|none|not):/.test(line))) return "Visual mode cannot safely edit nested or duration-qualified conditions.";
  if (hasDynamicHoldMapping(sectionLines(block, "hold"))) return "Visual mode is unavailable to prevent data loss: dynamic hold mappings are not represented by the visual editor. Edit this rule as YAML.";
  const alertError = unsupportedAlertConstruct(sectionLines(block, "alert"));
  if (alertError) return `Visual mode is unavailable to prevent data loss: ${alertError} Edit this rule as YAML.`;
  const intentError = unsupportedIntentConstruct(sectionLines(block, "intent"));
  if (intentError) return `Visual mode is unavailable to prevent data loss: ${intentError} Edit this rule as YAML.`;
  if (String(block || "").split("\n").some(hasUnquotedInlineComment)) return "Visual mode is unavailable to prevent data loss: YAML scalar inline comments cannot be preserved by the visual editor. Edit this rule as YAML.";
  return "";
}

function holdVisualModeError(block, hold) {
  const combinedError = "Visual mode cannot preserve Keep settings that combine 'until' and 'after'. Edit this rule as YAML.";
  if (hold?.until != null && (hold.after != null || hold.after_when_stops != null)) return combinedError;

  // The parsed definition is unavailable after the user edits YAML.
  const source = String(block || "");
  const lines = source.split(/\r?\n/);
  const ruleFieldIndent = source.match(/^ *- +(?=id:)/m)?.[0].length ?? 2;
  const header = new RegExp(`^ {${ruleFieldIndent}}(?:hold|'hold'|"hold")[ \\t]*:[ \\t]*(.*)$`);
  const start = lines.findIndex(line => header.test(line));
  if (start < 0) return "";
  const value = lines[start].match(header)[1];
  if (value && !value.startsWith("#")) return "Visual mode cannot preserve inline Keep settings. Edit this rule as YAML.";

  const fields = new Set();
  let childIndent;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    const indent = line.match(/^ */)[0].length;
    if (indent <= ruleFieldIndent) break;
    childIndent ??= indent;
    if (indent !== childIndent) continue;
    const key = line.match(/^ *(?:['"])?(until|after|after_when_stops)(?:['"])?[ \t]*:/);
    if (key) fields.add(key[1]);
  }
  return fields.has("until") && (fields.has("after") || fields.has("after_when_stops")) ? combinedError : "";
}

function unsupportedAlertConstruct(lines) {
  if (!lines.length) return "";
  if (lines.some((line) => /^\s{4}-\s/.test(line))) {
    const sections = [];
    let current = [];
    for (const line of lines) {
      if (/^\s{4}-\s+/.test(line)) {
        if (current.length) sections.push(current);
        current = [line.replace(/^\s{4}-\s+/, "    ")];
      } else if (current.length) current.push(line.replace(/^  /, ""));
    }
    if (current.length) sections.push(current);
    for (const section of sections) {
      const error = unsupportedAlertConstruct(section);
      if (error) return error;
    }
    return "";
  }
  const known = new Set(["name", "severity", "for", "resolve_after", "stale_after", "labels", "annotations", "escalations"]);
  for (const line of lines) {
    if (/^\s{8,}\S/.test(line) && !/^\s*#/.test(line)) return "nested or block-scalar Alert content is not represented by the visual editor.";
    const field = line.match(/^\s{4}([\w.-]+):/);
    if (field && !known.has(field[1])) return `Alert field '${field[1]}' is not represented by the visual editor.`;
    if (/^\s{4}labels:/.test(line) && !/^\s{4}labels:[ \t]*\{[^\n]*\}[ \t]*$/.test(line)) return "block or complex Alert labels are not represented by the visual editor.";
    if (/^\s{4}labels:/.test(line) && /"[^"]*,[^"]*"|'[^']*,[^']*'/.test(line)) return "Alert label values containing commas are not represented by the visual editor.";
    const annotation = line.match(/^\s{6}([\w.-]+):/);
    if (annotation && !/^\s{4}escalations:/.test(lines[lines.indexOf(line) - 1] || "") && !["summary", "description"].includes(annotation[1])) return `Alert annotation '${annotation[1]}' is not represented by the visual editor.`;
    if (/^\s{6}summary:[ \t]*[>|]/.test(line)) return "block-scalar Alert summaries are not represented by the visual editor.";
  }
  const text = lines.join("\n");
  if (/^\s{2}alert:[ \t]*\S+/m.test(text)) return "inline Alert mappings are not represented by the visual editor.";
  const escalationLines = lines.filter((line) => /^\s{6}-/.test(line));
  if (escalationLines.some((line) => !/^\s{6}-\s*\{\s*after:\s*[^,}]+,\s*severity:\s*[^,}]+\s*\}\s*$/.test(line))) return "complex Alert escalations are not represented by the visual editor.";
  if (/^\s{4}annotations:[ \t]*\S+/m.test(text)) return "inline Alert annotations are not represented by the visual editor.";
  return "";
}

function hasUnquotedInlineComment(line) {
  if (/^\s*#/.test(line)) return false;
  let quote = "";
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quote) {
      if (quote === '"' && character === "\\" && !escaped) { escaped = true; continue; }
      if (character === quote && !escaped) quote = "";
      escaped = false;
      continue;
    }
    if (character === "'" || character === '"') { quote = character; continue; }
    if (character === "#" && /\s/.test(line[index - 1] || "")) return true;
  }
  return false;
}

function hasDynamicHoldMapping(lines) {
  for (const line of lines) {
    const match = line.match(/^\s{4}(?:after|after_when_stops):\s*(.*)$/);
    if (!match) continue;
    const value = match[1].trim();
    if (!value || value.startsWith("#")) return true;
    if (isFlowMapping(value)) return true;
  }
  return false;
}

function isFlowMapping(value) {
  if (!value.startsWith("{")) return false;
  let quote = "";
  let escaped = false;
  let depth = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (quote) {
      if (quote === '"' && character === "\\" && !escaped) { escaped = true; continue; }
      if (character === quote && !escaped) quote = "";
      escaped = false;
      continue;
    }
    if (character === "'" || character === '"') { quote = character; continue; }
    if (character === "{") depth += 1;
    if (character === "}") {
      depth -= 1;
      if (depth === 0) return /^(?:\s*#.*)?$/.test(value.slice(index + 1));
      if (depth < 0) return false;
    }
  }
  return false;
}

function inlineLabelsContainQuotedComma(block) {
  const match = String(block || "").match(/^  labels:\s*\[([^\n]*)\]\s*(?:#.*)?$/m);
  if (!match) return false;
  let quote = "";
  for (let index = 0; index < match[1].length; index += 1) {
    const character = match[1][index];
    if (!quote && (character === "'" || character === '"')) quote = character;
    else if (character === quote && (quote === "'" || match[1][index - 1] !== "\\")) quote = "";
    else if (quote && character === ",") return true;
  }
  return false;
}

function unsupportedIntentConstruct(lines) {
  const directives = new Set(["select", "suppress", "include"]);
  const unsupportedMetadata = new Set(["linger", "transition", "animation", "animations", "generator", "generators"]);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const intentKey = line.match(/^\s{4}([\w.-]+):(?:\s.*)?$/);
    if (intentKey && directives.has(intentKey[1])) return `the nested intent '${intentKey[1]}' construct is not represented by the visual editor.`;

    const targetMetadata = line.match(/^\s{6}([\w.-]+):(?:\s*(.*))?$/);
    if (targetMetadata && unsupportedMetadata.has(targetMetadata[1])) return `target metadata '${targetMetadata[1]}' is not represented by the visual editor.`;
    if (targetMetadata && targetMetadata[1] === "apply") {
      if (targetMetadata[2]) return "inline application metadata is not represented by the visual editor.";
      const applyError = unsupportedApplyMetadata(lines, index);
      if (applyError) return applyError;
    }

    const fieldValue = line.match(/^\s{6}[\w.-]+:\s*(.*)$/);
    if (fieldValue && /(?:^|[{,]\s*)(animate|animation|generate|generator|generators)\s*:/.test(fieldValue[1])) return `intent ${fieldValue[1].match(/(animate|animation|generate|generator|generators)\s*:/)[1]} values are not represented by the visual editor.`;
    if (fieldValue?.[1].trim().startsWith("{")) return "nested intent mappings are not represented by the visual editor.";
    if (fieldValue && !fieldValue[1].trim() && targetMetadata[1] !== "apply") {
      const valueError = unsupportedBlockIntentValue(lines, index);
      if (valueError) return valueError;
    }
    const nestedOperator = line.match(/^\s{8}(\w+):/);
    if (nestedOperator && ["animate", "animation", "generate", "generator", "generators"].includes(nestedOperator[1])) return `intent ${nestedOperator[1]} values are not represented by the visual editor.`;
    if (nestedOperator && !["value", "min", "max", "offset", "multiply", "transition"].includes(nestedOperator[1])) return `nested intent operator '${nestedOperator[1]}' is not represented by the visual editor.`;
  }
  return "";
}

function unsupportedBlockIntentValue(lines, start) {
  const operators = new Set(["value", "min", "max", "offset", "multiply"]);
  const children = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= 6) break;
    children.push({ line, indent });
  }
  if (children.length !== 1 || children[0].indent !== 8) return "nested intent field values are not represented by the visual editor.";
  const operator = children[0].line.match(/^\s{8}(\w+):\s*(.+?)\s*$/);
  if (!operator || !operators.has(operator[1]) || operator[2].startsWith("{")) return "nested intent field values are not represented by the visual editor.";
  return "";
}

function unsupportedApplyMetadata(lines, start) {
  const transitionKeys = new Set(["assert", "change", "withdraw"]);
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= 6) break;
    const key = line.match(/^\s+(\w+):/);
    if (indent === 8 && key?.[1] !== "transition") return `application metadata '${key?.[1] || line.trim()}' is not represented by the visual editor.`;
    if (indent === 10 && (!key || !transitionKeys.has(key[1]))) return `transition metadata '${key?.[1] || line.trim()}' is not represented by the visual editor.`;
    if (indent > 10) return "nested application metadata is not represented by the visual editor.";
  }
  return "";
}

function sectionLines(contents, key) {
  const lines = String(contents || "").split("\n");
  const start = lines.findIndex((line) => new RegExp(`^\\s{2}${key}:\\s*$`).test(line));
  if (start < 0) return [];
  const out = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s{2}\w[\w.-]*:/.test(lines[index])) break;
    out.push(lines[index]);
  }
  return out;
}

function nestedSectionLines(lines, key) {
  const start = lines.findIndex((line) => new RegExp(`^\\s{4}${key}:\\s*$`).test(line));
  if (start < 0) return [];
  const out = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s{4}\w[\w.-]*:/.test(lines[index])) break;
    out.push(lines[index].replace(/^  /, ""));
  }
  return out;
}

function extractRuleBlock(contents, ruleId) {
  const bounds = findRuleBlock(contents, ruleId);
  if (!bounds) return "";
  const lines = String(contents || "").split("\n");
  return lines.slice(bounds.start, bounds.end).join("\n").trimEnd() + "\n";
}

function replaceRuleBlock(contents, ruleId, replacement) {
  const bounds = findRuleBlock(contents, ruleId);
  if (!bounds) return contents;
  const lines = String(contents || "").split("\n");
  return [...lines.slice(0, bounds.start), ...String(replacement).trimEnd().split("\n"), ...lines.slice(bounds.end)].join("\n").trimEnd() + "\n";
}

function appendRuleBlock(contents, replacement) {
  const source = String(contents || "");
  const block = String(replacement || "").trimEnd();
  if (!block) return source;
  if (!source) return `${block}\n`;

  let root = "";
  for (const line of source.split(/\r\n|[\r\n]/)) {
    const start = line.match(/^---(?:[ \t]+(.*))?$/);
    if (start) {
      root = /^[ \t]*(?:#.*)?$/.test(start[1] || "") ? "" : start[1];
    } else if (/^\.\.\.(?:[ \t]|$)/.test(line)) {
      root = "...";
    } else if (!root && !/^[ \t]*(?:#.*)?$/.test(line)) {
      root = line;
    }
  }
  // A separate list document keeps mapping sections and flow collections intact.
  const blockSequence = /^-(?:[ \t\r\n]|$)/;
  const separator = root && !(blockSequence.test(root) && blockSequence.test(block)) ? "---\n" : "";
  const newline = /[\r\n]$/.test(source) ? "" : "\n";
  return `${source}${newline}${separator}${block}\n`;
}

function extractRuleBlocks(contents) {
  const lines = String(contents || "").split("\n");
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^\s*-\s+id:\s*['"]?([^'"#\s]+)['"]?\s*(?:#.*)?$/);
    if (!match) continue;
    let end = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (isRuleBlockBoundary(lines[cursor])) { end = cursor; break; }
    }
    blocks.push({ id: match[1], block: lines.slice(index, end).join("\n").trimEnd() + "\n" });
    index = end - 1;
  }
  return blocks;
}

function findRuleBlock(contents, ruleId) {
  const lines = String(contents || "").split("\n");
  const idPattern = new RegExp(`^\\s*-\\s+id:\\s*['\"]?${escapeRegExp(ruleId)}['\"]?\\s*(?:#.*)?$`);
  let start = -1;
  for (let index = 0; index < lines.length; index += 1) if (idPattern.test(lines[index])) { start = index; break; }
  if (start < 0) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) if (isRuleBlockBoundary(lines[index])) { end = index; break; }
  return { start, end };
}

function isRuleBlockBoundary(line) {
  return /^(?:---|\.\.\.)(?:[ \t\r]|$)/.test(line) || /^\s*-\s+id:\s*/.test(line);
}

function extractScalar(contents, key) {
  const match = String(contents || "").match(new RegExp(`^\\s{2}${key}:\\s*(.+?)\\s*$`, "m"));
  return match ? stripQuotes(match[1]) : "";
}

function extractIndentedScalar(lines, key) {
  const match = lines.join("\n").match(new RegExp(`^\\s{4,6}${key}:\\s*(.+?)\\s*$`, "m"));
  return match ? stripQuotes(match[1]) : "";
}

function extractNestedScalar(contents, section, key) {
  return extractIndentedScalar(sectionLines(contents, section), key);
}

function extractInlineList(contents, key) {
  const value = extractScalar(contents, key);
  if (!value.startsWith("[") || !value.endsWith("]")) return [];
  return value.slice(1, -1).split(",").map((item) => stripQuotes(item.trim())).filter(Boolean);
}

function objectToFields(object) {
  const fields = Object.entries(object || {}).map(([name, value]) => ({ name, operator: "value", value: Array.isArray(value) ? `[${value.join(", ")}]` : String(value) }));
  return fields.length ? fields : [{ name: "state", operator: "value", value: "on" }];
}

function guidedIntegerIsValid(field, value) {
  return field.kind !== "int" || (/^\d+$/.test(value) && Number(value) <= field.maximum);
}
