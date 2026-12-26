function scenarioInput(label, name, model, key, attrs, type = "text", extra = "") {
  const value = type === "checkbox"
    ? (model[name] ? "checked" : "")
    : `value="${escapeHtml(model[name] || "")}"`;
  return `<label class="field"><span>${label}</span><input type="${type}" ${value} ${attrs}
    data-scenario-field="${name}" data-focus-key="${key}-${name}" ${extra}></label>`;
}

function renderScenarioBuilder(steps, selectors) {
  return `${steps.map((step, index) => {
    const key = `step-${index}`;
    const attrs = `data-step="${index}"`;
    const rows = (group, heading, valueLabel, addLabel) => `<div class="scenario-group">
      ${step[group].map((row, rowIndex) => {
        const rowAttrs = `${attrs} data-group="${group}" data-index="${rowIndex}"`;
        const rowKey = `${key}-${group}-${rowIndex}`;
        return `<fieldset class="scenario-row"><legend>${heading} ${rowIndex + 1}</legend>
          ${scenarioInput("Entity ID", "entity", row, rowKey, rowAttrs)}
          ${group === "states" ? scenarioInput("Field (defaults to state)", "field", row, rowKey, rowAttrs) : ""}
          ${scenarioInput(valueLabel, "value", row, rowKey, rowAttrs)}
          ${group === "states"
            ? scenarioInput("Value is JSON", "json", row, rowKey, rowAttrs, "checkbox")
            : scenarioInput("Simulate manual control", "manual", row, rowKey, rowAttrs, "checkbox")}
          <button class="secondary small" data-action="scenario-remove-row" ${rowAttrs} aria-label="Remove ${heading.toLowerCase()} ${rowIndex + 1} from step ${index + 1}">Remove</button>
        </fieldset>`;
      }).join("")}
      <button class="secondary small" data-action="scenario-add-row" ${attrs} data-group="${group}" data-focus-key="${key}-add-${group}">${addLabel}</button>
    </div>`;
    return `<fieldset class="scenario-step"><legend>Step ${index + 1}</legend>
      <div class="scenario-row">
        ${scenarioInput("Advance (ms)", "advance", step, key, attrs, "number", 'min="0" step="1"')}
        ${scenarioInput("Local time", "time", step, key, attrs, "time")}
        ${scenarioInput("Reject service calls", "reject", step, key, attrs, "checkbox")}
      </div>
      ${rows("states", "Condition input", "Value", "Add condition input")}
      ${rows("actual", "Target state", "State", "Add Target state")}
      ${steps.length > 1 ? `<button class="secondary small" data-action="scenario-remove-step" data-index="${index}">Remove step ${index + 1}</button>` : ""}
    </fieldset>`;
  }).join("")}
  <button class="secondary small" data-action="scenario-add-step" ${steps.length >= 500 ? "disabled" : ""}>Add step</button>
  <details data-key="scenario-selectors"><summary>Selector memberships</summary>
    ${selectors.map((row, index) => {
      const attrs = `data-index="${index}"`;
      const key = `selector-${index}`;
      return `<fieldset class="scenario-row"><legend>Selector ${index + 1}</legend>
        ${["domain", "area", "label", "device", "entity", "purpose"].map((filter) =>
          scenarioInput(filter[0].toUpperCase() + filter.slice(1), filter, row, key, attrs)
        ).join("")}
        ${scenarioInput("Target IDs (comma-separated, blank for no matches)", "targets", row, key, attrs)}
        <button class="secondary small" data-action="scenario-remove-row" ${attrs} aria-label="Remove selector ${index + 1}">Remove</button>
      </fieldset>`;
    }).join("")}
    <button class="secondary small" data-action="scenario-add-row" data-focus-key="scenario-add-selector">Add selector membership</button>
  </details>`;
}

function renderSimulationImpact(steps) {
  let previous = new Map();
  const value = (snapshot) => snapshot == null ? "—" : escapeHtml(JSON.stringify(snapshot));
  return steps.map((step, index) => {
    const targets = new Map((step.targets || []).map((target) => [target.target, target]));
    const names = new Set([...targets.keys(), ...previous.keys()]);
    const rows = [...names].map((name) => {
      const target = targets.get(name);
      return `<tr><th scope="row">${escapeHtml(name)}</th><td>${value(previous.get(name)?.desired)}</td>
        <td>${value(target?.desired)}</td><td>${value(target?.actual)}</td>
        <td>${target?.manual_override ? "Manual override" : "—"}</td></tr>`;
    }).join("");
    previous = targets;
    const failures = (step.calls || []).filter((call) => call.rejected);
    const eventFailures = (step.events || []).filter((event) => event.kind === "service_failed");
    return `<details data-key="scenario-impact-${index}"><summary>Step ${index + 1} · ${escapeHtml(step.now_ms ?? 0)} ms ·
      ${names.size} Targets${failures.length || eventFailures.length ? " · Service failure" : ""}</summary>
      ${rows ? `<div class="scenario-table" tabindex="0" role="region" aria-label="Step ${index + 1} Target impact">
        <table><thead><tr><th scope="col">Target</th><th scope="col">Desired before</th><th scope="col">Desired after</th>
        <th scope="col">Observed state</th><th scope="col">Override</th></tr></thead><tbody>${rows}</tbody></table>
      </div>` : "<p>No Target consequences.</p>"}
      ${failures.length ? `<ul>${failures.map((call) => `<li>Rejected call: ${escapeHtml(call.domain)}.${escapeHtml(call.service)} ${value(call.data?.entity_id)}</li>`).join("")}</ul>` : ""}
      ${eventFailures.length ? `<ul>${eventFailures.map((event) => `<li>Service failed for ${escapeHtml(event.target)}.</li>`).join("")}</ul>` : ""}
    </details>`;
  }).join("");
}

function renderSimulationSummary(result) {
  const steps = result?.steps || [];
  const active = steps.reduce((count, step) => count + (step.active_rules?.length || 0), 0);
  const targets = steps.flatMap((step) => step.targets || []);
  const effects = steps.flatMap((step) => step.effects || []);
  const alerts = steps.flatMap((step, index) => (step.alerts || []).map((alert) => ({ ...alert, step: index + 1 })));
  const transitions = steps.flatMap((step, index) => (step.alert_transitions || []).map((transition) => ({ ...transition, step: index + 1 })));
  const receiverCalls = steps.flatMap((step, index) => (step.receiver_calls || []).map((call) => ({ ...call, step: index + 1 })));
  const obligations = steps.flatMap((step) => step.notification_obligations || []);
  const routed = steps.reduce((count, step) => count + (step.alert_routes?.length || 0), 0);
  const restarts = steps.filter((step) => step.checkpoint === "restart").length;
  const suppressed = steps.reduce((count, step) => count + (step.acknowledged_instance_ids?.length || 0) + (step.silenced_instance_ids?.length || 0), 0);
  return `<div class="simulation-results"><div class="consequences"><strong>${steps.length} timeline step${steps.length === 1 ? "" : "s"}</strong><p>${active} active Rule observations across the timeline.</p></div><section><h3>Targets</h3><p>${targets.length ? `${targets.length} Target projection${targets.length === 1 ? "" : "s"}.` : "No Target consequences."}</p>${renderSimulationImpact(steps)}</section><section><h3>Effects</h3><p>${effects.length ? `${effects.length} Effect${effects.length === 1 ? "" : "s"} would fire.` : "No Effects."}</p></section><section><h3>Alert consequences</h3>${alerts.length ? `<ul>${alerts.map((alert) => `<li>Step ${alert.step}: <strong>${escapeHtml(alert.name || "Alert")}</strong> is ${escapeHtml(alert.state || "unknown")}${alert.evaluation_status ? ` (${escapeHtml(alert.evaluation_status)} evidence)` : ""}</li>`).join("")}</ul>` : `<p>No Alert consequences.</p>`}</section><section><h3>Alert transitions</h3>${transitions.length ? `<ul>${transitions.map((transition) => `<li>Step ${transition.step}: ${escapeHtml(transition.name || "Alert")} &rarr; ${escapeHtml(transition.to || "unknown")}${transition.reason ? ` (${escapeHtml(transition.reason)})` : ""}</li>`).join("")}</ul>` : `<p>No Alert transitions.</p>`}</section><section><h3>Routing and suppression</h3><p>${routed} routed Alert projection${routed === 1 ? "" : "s"}; ${suppressed} acknowledged or Silenced projection${suppressed === 1 ? "" : "s"}.</p></section><section><h3>Notification delivery</h3><p>${obligations.length} durable obligation projection${obligations.length === 1 ? "" : "s"}; ${receiverCalls.length} Receiver call${receiverCalls.length === 1 ? "" : "s"}; ${restarts} restart checkpoint${restarts === 1 ? "" : "s"}.</p>${receiverCalls.length ? `<ul>${receiverCalls.map((call) => `<li>Step ${call.step}: ${escapeHtml(call.message_kind || "notification")} ${escapeHtml(call.result || "unknown")}</li>`).join("")}</ul>` : ""}</section></div>`;
}

function renderDetailValues(values, formatter = String) {
  return `<dl class="detail-values">${values.filter(([, value]) => value != null).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(formatter(value))}</dd></div>`).join("") || `<div class="muted">No timestamps available.</div>`}</dl>`;
}
