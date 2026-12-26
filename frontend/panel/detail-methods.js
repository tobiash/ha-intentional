  _renderDevices() {
    if (this._activity) return this._renderActivity();
    const groups = buildDeviceGroups(this._world || {}, this._ledgerRules(), this._hass || {}, this._deviceSearch);
    return `<section class="overview device-explorer">
      <button class="secondary" data-action="devices-overview">All rules</button>
      <h1>Devices</h1>
      ${this._activityAllowed() ? '<p><button class="secondary" data-action="open-activity">All device activity</button></p>' : ""}
      <label for="device-search">Search devices or entities</label>
      <input id="device-search" type="search" value="${escapeHtml(this._deviceSearch)}">
      ${this._worldError ? `<p role="status">${this._world ? "Showing the last Intentional snapshot." : "Intentional live status unavailable."} <button class="secondary" data-action="refresh-world">Retry live status</button></p>` : ""}
      ${!this._world && !this._worldError ? '<p role="status">Loading live status…</p>' : ""}
      ${this._loadError ? '<p role="status">Rule document unavailable. Some rule details may be missing.</p>' : ""}
      ${groups.length ? groups.map(group => `<section class="card device-group" data-key="${escapeHtml(group.key)}">
        <h2>${escapeHtml(group.name)}${group.area ? ` <small class="muted">· ${escapeHtml(group.area)}</small>` : ""}</h2>
        ${group.targets.map(target => this._renderDeviceTarget(target)).join("")}
      </section>`).join("") : this._world || this._worldError ? `<p>${this._deviceSearch.trim() ? "No targets match your search." : "No known Intentional targets."}</p>` : ""}
    </section>`;
  }

  _renderDeviceTarget(target) {
    const { id, title, projection, rules, intents } = target;
    const runtime = projection?.reconciliation || {};
    const manual = projection?.manual_override;
    const desired = projection?.desired ?? target.record?.desired;
    const describeState = observed => {
      const values = Object.fromEntries(Object.keys(desired || {}).filter(field => field !== "state"
        && observed.attributes?.[field] != null).map(field => [field, observed.attributes[field]]));
      return [this._targetState(target, observed) || "Unknown", Object.keys(values).length ? formatValue(values) : ""].filter(Boolean).join(" · ");
    };
    const live = target.liveState != null ? describeState(target.liveState) : "Unavailable";
    const snapshot = projection?.actual ?? target.record?.actual;
    const match = projection?.plan_match;
    const planCheck = desired != null && match ? (projection.actual == null ? "Unconfirmed"
      : match === "match" ? "Matched" : match === "mismatch" ? "Differed" : "Unconfirmed") : null;
    const contributing = new Set((projection?.fields || []).flatMap(field => [field.provider?.rule_id, ...(field.modifiers || []).map(item => item.rule_id)]).filter(Boolean));
    const fields = (projection?.fields || []).map(field => `<li><strong>${escapeHtml(field.field)}</strong>
      ${field.provider ? `<span>Set by ${this._ruleLink(field.provider.rule_id)}</span>` : ""}
      ${(field.modifiers || []).map(item => `<span>${escapeHtml(item.operation)} ${escapeHtml(formatValue(item.value))} from ${this._ruleLink(item.rule_id)}</span>`).join("")}
      ${field.losing_providers?.length ? `<span>Overridden: ${field.losing_providers.map(item => this._ruleLink(item.rule_id)).join(", ")}</span>` : ""}
      </li>`).join("");
    const timers = [
      ...intents.filter(intent => intent.rule_id && Number.isFinite(intent.created_at_ms) && Number.isFinite(intent.ttl_ms))
        .map(intent => `<li>${this._ruleLink(intent.rule_id)} expires at ${escapeHtml(formatMsTimestamp(intent.created_at_ms + intent.ttl_ms))}</li>`),
      ...(runtime.retry?.remaining_ms == null ? [] : [`<li>Retry ${formatRemaining(runtime.retry.remaining_ms)}</li>`]),
      ...(runtime.transition_suppressed && runtime.transition_suppressed_until_ms != null ? [`<li>Transition grace ends at ${escapeHtml(formatMsTimestamp(runtime.transition_suppressed_until_ms))}</li>`] : []),
    ];
    return `<details class="device-target" data-key="device-target:${escapeHtml(id)}">
      <summary data-focus-key="device-summary:${escapeHtml(id)}"><strong>${escapeHtml(title)}</strong>
        <span class="muted">${title === id ? "" : `${escapeHtml(id)} · `}Live state: ${escapeHtml(live)}${manual ? " · Manual control" : ""}</span>
      </summary>
      ${renderDetailValues([
        ["Live Home Assistant state", live],
        ["Desired state in snapshot", desired == null ? (this._world ? "No active desired state reported" : "Unavailable") : formatValue(desired)],
        [projection?.actual != null ? "State at last plan check" : "Last reported state", snapshot == null ? null : describeState(snapshot)],
        ["Service plan at last check", planCheck],
      ])}
      ${manual ? `<p><strong>Manual override</strong> · ${escapeHtml(manual.resume === "until_vacant" ? `Until ${manual.vacancy_entity} is vacant for ${manual.vacancy_for_ms / 1000}s` : manual.resume === "activation" ? "Until dismissed activations end" : manual.remaining_ms == null ? "Until resumed" : `Expires ${formatRemaining(manual.remaining_ms)}`)}${manual.fields?.length ? ` · ${escapeHtml(manual.fields.join(", "))}` : ""}</p>` : ""}
      ${projection?.dismissed_rule_ids?.length ? `<p>Dismissed: ${projection.dismissed_rule_ids.map(ruleId => this._ruleLink(ruleId)).join(", ")}</p>` : ""}
      ${fields ? `<h3>Contributors by field</h3><ul class="evidence-list">${fields}</ul>` : target.record?.rule_id ? `<p>Contributor: ${this._ruleLink(target.record.rule_id)}</p>` : ""}
      ${rules.length ? `<h3>Rules for this target</h3><ul class="evidence-list">${rules.map(rule => {
        const phase = rule.targetStatus;
        const status = phase?.state === "dismissed" ? "Dismissed"
          : phase?.state === "inactive" && this._ruleIsActive(phase) ? "Inactive on this target"
          : phase ? classifyRulePhase({ ...phase, statusKnown: true }).text : rule.phaseText;
        const wait = phase ? phase.for_remaining_ms : rule.for_remaining_ms;
        const hold = phase ? phase.hold_after : rule.hold_after;
        const suppliesField = [...contributing].some(id => id === rule.id || id.startsWith(`${rule.id}:`));
        return `<li><span>${this._ruleLink(rule.id)} · ${escapeHtml(status || "Status unavailable")}${suppliesField ? " · Contributing" : ""}${wait == null ? "" : ` · Starts ${formatRemaining(wait)} if conditions hold`}${hold?.remaining_ms == null ? "" : ` · Hold ends ${formatRemaining(hold.remaining_ms)}`}</span></li>`;
      }).join("")}</ul>` : ""}
      ${timers.length ? `<h3>Timers</h3><ul class="evidence-list">${timers.join("")}</ul>` : ""}
      ${this._activityAllowed() ? `<button class="link-button" data-action="open-activity" data-target="${escapeHtml(id)}"
        aria-label="Activity for ${escapeHtml(id)}">Activity</button>` : ""}
      ${id.includes(".") ? `<button class="link-button" data-action="open-entity" data-entity-id="${escapeHtml(id)}" data-focus-key="device-ha:${escapeHtml(id)}">Open in Home Assistant</button>` : ""}
    </details>`;
  }

  _renderAlertWorkspace() {
    if (this._selectedAlertId) return this._renderAlertDetail();
    if (this._alertsError) return `<section class="workspace"><div class="ledger-head alert-head"><h2>Alert state unavailable</h2></div><div class="error-box" role="alert">${escapeHtml(this._alertsError)}</div><button class="secondary" data-action="reload-alerts">Retry Alerts</button></section>`;
    const alerts = sortAlerts(this._alerts.filter(alert => alert.state !== "resolved"));
    const resolved = this._resolvedAlerts;
    const firing = alerts.filter((alert) => alert.state === "firing").length;
    return `<section class="workspace">
      <div class="ledger-head alert-head"><h2>${this._alertsBusy && !this._alerts.length ? "Loading Alerts…" : firing ? `${firing} firing` : "No Alerts firing"}</h2></div>
      ${alerts.length ? `<div class="alert-ledger">${alerts.map((alert) => this._renderAlertRow(alert)).join("")}</div>` : this._alertsBusy ? `<div class="empty card" role="status">Reading current Alerts…</div>` : `<div class="empty card">No Alert definitions are currently reported.</div>`}
      ${this._resolvedAlertTotal || this._resolvedAlertsVisible ? `<section class="card"><h3>Resolved history (${this._resolvedAlertTotal})</h3><button class="secondary" data-action="toggle-resolved">${this._resolvedAlertsVisible ? "Hide resolved history" : "Show resolved history"}</button>${this._resolvedAlertsVisible ? `<button class="secondary" data-action="refresh-resolved" ${this._resolvedBusy ? "disabled" : ""}>Refresh history</button>${this._resolvedError ? `<p role="alert">${escapeHtml(this._resolvedError)}</p>` : ""}<div class="alert-ledger">${resolved.map(alert => this._renderAlertRow(alert)).join("")}</div><p>${this._resolvedBusy ? "Loading history…" : `Showing ${resolved.length} of ${this._resolvedAlertTotal}, newest first.`}</p>${this._resolvedCursor ? `<button class="secondary" data-action="more-resolved" ${this._resolvedBusy ? "disabled" : ""}>Show 25 more</button>` : ""}` : ""}</section>` : ""}
    </section>`;
  }

  _renderAlertRow(alert) {
    const state = ["firing", "pending", "resolved", "inactive"].includes(alert.state) ? alert.state : "inactive";
    const severity = ["critical", "warning", "info"].includes(alert.severity) ? alert.severity : "info";
    const stale = alert.evaluation_status === "stale";
    const ruleExists = this._uniqueRules().some((rule) => rule.id === alert.rule_id);
    const rule = ruleExists
      ? `<button class="link-button" data-action="open-alert-rule" data-rule-id="${escapeHtml(alert.rule_id)}">Rule ${escapeHtml(alert.rule_id)}</button>`
      : `<span>Rule ${escapeHtml(alert.rule_id || "unknown")}</span>`;
    return `<article data-key="alert:${escapeHtml(alert.instance_id || `${alert.rule_id}:${alert.name}`)}" class="alert-row ${state} severity-${severity}${stale ? " stale" : ""}">
      <div class="alert-row-head"><div><span class="eyebrow">${state === "inactive" ? "Configured check" : escapeHtml(severity)}</span><h2>${escapeHtml(state === "inactive" ? alert.name || "Configured Alert" : alert.summary || alert.name || "Unnamed Alert")}</h2></div><div class="alert-badges"><span class="state-badge">${state === "inactive" ? "Not firing" : escapeHtml(state)}</span>${stale ? `<span class="stale-badge">Stale evaluation</span>` : ""}</div></div>
      <p>${state === "inactive" ? `Will report: ${escapeHtml(alert.summary || alert.name)}` : escapeHtml(alert.name || "Unnamed Alert")}</p>
      <div class="alert-meta">${rule}<span>Evaluation: ${escapeHtml(alert.evaluation_status || "unknown")}</span><span>Instance: ${escapeHtml(alert.instance_id || "none")}</span></div>
      ${alert.instance_id ? `<div class="detail-actions"><button class="secondary" data-action="open-alert-detail" data-instance-id="${escapeHtml(alert.instance_id)}">View Alert instance</button></div>` : ""}
    </article>`;
  }

  _renderAlertDetail() {
    if (this._alertDetailError) return `<section class="workspace"><div class="sticky-top visible"><button class="secondary back" data-action="back-alerts">Back to Alerts</button></div><div class="error-box" role="alert">${escapeHtml(this._alertDetailError)}</div><button class="secondary" data-action="reload-alert-detail">Retry detail</button></section>`;
    if (!this._alertDetail) return `<section class="workspace"><div class="sticky-top visible"><button class="secondary back" data-action="back-alerts">Back to Alerts</button></div><div role="status" class="card">Loading Alert instance...</div></section>`;
    const instance = this._alertDetail.instance || {};
    const firing = instance.state === "firing";
    const acknowledgment = instance.acknowledged === true;
    const suppression = Array.isArray(instance.suppression) ? instance.suppression : [];
    const labels = Object.entries(instance.labels || {}).map(([key, value]) => `<span><strong>${escapeHtml(key)}</strong>=${escapeHtml(value)}</span>`).join("");
    const audit = (this._alertDetail.audit || []).map((event) => `<li><strong>${escapeHtml(event.event || `${event.from || "inactive"} to ${event.to || "unknown"}`)}</strong><span>${escapeHtml(formatMsTimestamp(event.at_ms))}${event.reason ? ` · ${escapeHtml(event.reason)}` : ""}${event.actor ? ` · ${escapeHtml(event.actor)}` : ""}</span></li>`).join("");
    const routes = (this._alertDetail.routing || []).flatMap((result) => result.routes || []).map((route) => `<li><strong>${escapeHtml(route.route_id || "route")}</strong><span>${route.receiver ? `Receiver ${escapeHtml(route.receiver)} · ` : ""}group ${escapeHtml(JSON.stringify(route.group_key || {}))}${route.suppression ? ` · suppressed: ${escapeHtml(typeof route.suppression === "string" ? route.suppression : JSON.stringify(route.suppression))}` : ""}</span></li>`).join("");
    const deliveries = (this._alertDetail.delivery || []).map((item) => `<li><strong>${escapeHtml(item.status || "unknown")}</strong><span>${escapeHtml(item.destination?.type || "destination")} · ${escapeHtml(item.message_kind || "notification")} · attempt ${escapeHtml(item.attempt ?? 0)}${item.accepted_at_ms ? ` · accepted ${escapeHtml(formatMsTimestamp(item.accepted_at_ms))}` : ""}${item.next_attempt_at_ms ? ` · next ${escapeHtml(formatMsTimestamp(item.next_attempt_at_ms))}` : ""}${item.error_class ? ` · ${escapeHtml(item.error_class)}` : ""}</span></li>`).join("");
    return `<article class="workspace alert-detail">
      <div class="sticky-top visible"><button class="secondary back" data-action="back-alerts">Back to Alerts</button><span>${escapeHtml(instance.name || "Alert instance")}</span></div>
      <section class="card"><div class="alert-row-head"><div><span class="eyebrow">${escapeHtml(instance.severity || "info")}</span><h2>${escapeHtml(instance.summary || instance.name || "Alert instance")}</h2></div><span class="state-badge">${escapeHtml(instance.state || "unknown")}</span></div><p>${escapeHtml(instance.name || "Unnamed Alert")} · <button class="link-button" data-action="open-alert-rule" data-rule-id="${escapeHtml(instance.rule_id || "")}">Rule ${escapeHtml(instance.rule_id || "unknown")}</button></p><p class="muted">Definition revision: ${escapeHtml(instance.definition_revision || "unavailable")} · Alerting health: ${escapeHtml(this._alertDetail.health?.status || "unknown")}</p></section>
      <section class="card detail-grid"><div><h3>Lifecycle</h3>${renderDetailValues([["Active", instance.active_at_ms], ["Firing", instance.firing_at_ms], ["Resolved", instance.resolved_at_ms], ["Observed", instance.observed_at_ms], ["Next deadline", instance.next_deadline_ms]], formatMsTimestamp)}${instance.reason ? `<p><strong>Reason:</strong> ${escapeHtml(instance.reason)}</p>` : ""}</div><div><h3>Evidence</h3><p><strong>${escapeHtml(instance.evaluation_status || "unavailable")}</strong></p><p>${instance.evaluation_status === "stale" ? "Evidence is stale; lifecycle state is retained until a successful observation." : instance.evaluation_status === "grace" ? "Evidence is temporarily unknown within its grace period." : instance.evaluation_status === "current" ? "Latest evidence is current." : "Evidence status is not available for this retained instance."}</p></div></section>
      <section class="card"><h3>Labels</h3><div class="policy-labels">${labels || `<span class="muted">No labels available.</span>`}</div></section>
      <section class="card"><h3>Acknowledgment and suppression</h3>${acknowledgment ? `<p>Acknowledged.</p>` : `<p>Not acknowledged.</p>`}<p>Suppression: ${escapeHtml(suppression.join(", ") || "none")}</p></section>
      <section class="card"><h3>Routing and grouping</h3>${routes ? `<ol class="audit-list">${routes}</ol>` : `<p class="muted">No matching route retained.</p>`}</section>
      <section class="card"><h3>Notification delivery</h3>${deliveries ? `<ol class="audit-list">${deliveries}</ol>` : `<p class="muted">No delivery obligations retained for this instance.</p>`}</section>
      <section class="card"><h3>Audit</h3>${audit ? `<ol class="audit-list">${audit}</ol>` : `<p class="muted">No audit events retained for this instance.</p>`}</section>
      ${firing ? `<section class="card form-card"><h3>Controls</h3>${acknowledgment ? `<button class="secondary" data-action="revoke-acknowledgment" ${this._alertsBusy ? "disabled" : ""}>Revoke acknowledgment</button>` : `<label class="field"><span>Acknowledgment comment (optional)</span><input data-alert-comment data-focus-key="alert-comment" value="${escapeHtml(this._alertComment)}"></label><button data-action="acknowledge-alert" ${this._alertsBusy ? "disabled" : ""}>Acknowledge</button>`}<label class="field"><span>One-hour Silence reason</span><input data-silence-reason data-focus-key="silence-reason" value="${escapeHtml(this._silenceReason)}" required></label><button class="secondary" data-action="silence-alert" ${this._alertsBusy ? "disabled" : ""}>Silence notifications for 1 hour</button></section>` : ""}
    </article>`;
  }

  _renderPolicyWorkspace() {
    if (!this._policyLoaded && !this._policyBusy && !this._policyError) void this._loadPolicy();
    const fingerprint = candidateFingerprint(this._policyContents);
    const checked = this._policyStage === "Checked" && this._policyCheckedFingerprint === fingerprint;
    const reviewed = this._policyStage === "Reviewed" && this._policyReviewedFingerprint === fingerprint;
    const generation = this._policyDocument?.generation || "not loaded";
    return `<section class="workspace policy-workspace">
      <div class="ledger-head policy-head"><h2>Alert routing</h2></div>
      ${this._policyError ? `<div class="error-box" role="alert">${escapeHtml(this._policyError)}</div>` : ""}
      ${this._policyConfirmation ? `<div class="warning-box" role="alert"><strong>Confirm delivery fanout increase</strong><p>The server projected ${escapeHtml(this._policyConfirmation.fanout ?? "a larger")} Receiver destination${this._policyConfirmation.fanout === 1 ? "" : "s"}. Publish only if this spike is intentional.</p><button data-action="policy-confirm-spike" ${this._policyBusy ? "disabled" : ""}>Confirm spike and publish</button></div>` : ""}
      ${!this._policyLoaded ? `<section class="card"><div role="status">${this._policyBusy ? "Loading Alerting Policy..." : "Alerting Policy unavailable."}</div>${this._policyError ? `<button class="secondary" data-action="reload-policy">Retry policy</button>` : ""}</section>` : `
        <section class="two-pane policy-layout">
          <div class="card editor-stack"><div class="card-header"><div><h2>Policy document</h2><p>Generation ${escapeHtml(generation)}</p></div><span class="stage-badge">${escapeHtml(this._policyStage)}</span></div><textarea class="yaml-editor policy-yaml" aria-label="Alert policy YAML" data-policy-yaml data-focus-key="policy-yaml" spellcheck="false">${escapeHtml(this._policyContents)}</textarea></div>
          <div class="editor-stack">
            <section class="card form-card"><div><h2>Test alerts</h2><p>Current alerts are included. Add optional examples in JSON.</p></div><textarea class="small-textarea mono synthetic-alerts" aria-label="Test alerts JSON" data-policy-alerts data-focus-key="policy-alerts" spellcheck="false">${escapeHtml(this._policySyntheticText)}</textarea></section>
            <section class="card"><h2>Check</h2>${this._policyCheck?.valid === true ? `<div class="ok">Policy YAML checked successfully.</div>` : this._policyCheck?.errors?.length ? `<div class="error-box" role="alert">${this._policyCheck.errors.map(escapeHtml).join("<br>")}</div>` : `<p>Check parses and validates the candidate with no synthetic Alerts.</p>`}</section>
            <section class="card policy-preview"><span class="eyebrow">Synthetic preview</span><h2>Routing result</h2>${renderPolicyPreview(this._policyPreview)}</section>
            <section class="card form-card"><h2>Test Receiver</h2><p>Send one administrator-requested, rate-limited test through every destination in a configured Receiver.</p><label class="field"><span>Receiver name</span><input data-receiver-test-name value="${escapeHtml(this._receiverTestName)}" placeholder="household"></label><button class="secondary" data-action="policy-test-receiver" ${this._policyBusy || !this._receiverTestName.trim() ? "disabled" : ""}>Send test</button>${this._receiverTestResult ? `<p role="status">${escapeHtml(this._receiverTestResult)}</p>` : ""}</section>
            <section class="card"><h2>Policy history</h2>${this._policyHistory.length ? `<ol class="audit-list">${this._policyHistory.map((item) => `<li><code>${escapeHtml(item.generation)}</code><button class="secondary small" data-action="policy-rollback" data-generation="${escapeHtml(item.generation)}">Restore</button></li>`).join("")}</ol>` : `<p class="muted">No prior policy generations retained.</p>`}</section>
          </div>
        </section>
        <nav class="publish-bar" aria-label="Alerting Policy draft workflow"><span>${escapeHtml(this._policyStage)}</span><button class="secondary" data-action="policy-check" ${this._policyBusy ? "disabled" : ""}>Check</button><button class="secondary" data-action="policy-review" ${this._policyBusy || !checked ? "disabled" : ""}>Review synthetic preview</button><button data-action="policy-publish" ${this._policyBusy || !reviewed || this._policyConfirmation ? "disabled" : ""}>Publish</button></nav>`}
    </section>`;
  }

  _renderRuleDetail() {
    const rules = this._ledgerRules();
    const rule = rules.find((item) => item.id === this._selectedRuleId);
    if (!rule) return this._renderOverview();
    const editorError = visualModeError(rule.block, rule.definition);
    const heading = this._ruleHeadings(rules).get(rule.id);
    const active = this._ruleIsActive(rule);
    const matching = [], unavailable = [], remaining = [];
    for (const target of rule.targets) {
      const health = this._targetHealth(target);
      if (health === "match") matching.push(target);
      else if (health === "unavailable") unavailable.push(target);
      else if (rule.targets.length > 1 || !["mismatch", "unknown"].includes(health)) remaining.push(target);
    }
    const attention = this._worldError || rule.section === "attention" || (active && matching.length < rule.targets.length);
    const tone = attention ? "attention" : active && matching.length ? "ok" : "neutral";
    const targetRows = targets => targets.map(target => this._renderTargetExplanation(target, rule.targets.length > 1)).join("");
    const conditions = rule.presentation.evidence.map(item => {
      const current = this._displayState(item.entity, this._hass?.states?.[item.entity]?.state);
      const expected = this._conditionExpected(item);
      const when = rule.definition?.while ?? rule.definition?.observe ?? rule.definition?.when;
      const direct = typeof when === "object" && when && Object.hasOwn(when, item.entity);
      return [this._friendlyName(item.entity), direct && expected && current !== expected ? `${current} · needs ${expected}` : current];
    });
    const rawConditions = rule.presentation.evidence.map(item => [item.entity, `${this._hass?.states?.[item.entity]?.state ?? "unknown"} · needs ${item.expected}`]);
    const showStatusExplanation = rule.error || ["held", "lingering"].includes(rule.phase);
    const conditionHeading = rule.blocked_by?.length ? "What blocks this rule" : active ? "Why this rule applies" : rule.section === "waiting" && rule.statusKnown ? "Why this rule is waiting" : "When this rule applies";
    const inactiveGroup = !active && rule.targets.length > 1 && rule.section !== "attention";
    const technicalKey = escapeHtml(`rule-technical:${rule.id}`);
    const matchingKey = escapeHtml(`rule-matching:${rule.id}`);
    const historyKey = escapeHtml(`rule-reconciliation:${rule.id}`);
    const deviceRows = `
      ${unavailable.length ? `<section class="rule-detail-section"><h2>Unavailable</h2>${targetRows(unavailable)}</section>` : ""}
      ${remaining.length ? `<section class="rule-detail-section"><h2>${rule.targets.length === 1 ? "Device" : "Other devices"}</h2>${targetRows(remaining)}</section>` : ""}
      ${matching.length && rule.targets.length > 1 ? `<details class="rule-disclosure" data-key="${matchingKey}" data-focus-key="${matchingKey}"><summary data-focus-key="${matchingKey}:summary">${matching.length} matching device${matching.length === 1 ? "" : "s"}</summary>${targetRows(matching)}</details>` : ""}
      ${this._renderCompetingRules(rule)}`;
    return `<article class="detail card rule-detail" data-key="rule-detail:${escapeHtml(rule.id)}">
      <button class="secondary back rule-detail-back" data-action="back">${this._deviceReturn ? "Back to devices" : "All rules"}</button>
      <div class="rule-detail-heading">${deviceIcon(rule.targets.length === 1 ? rule.targets[0].id : "")}<h1 data-focus-key="rule-detail-title" tabindex="-1">${escapeHtml(heading)}</h1></div>
      ${this._worldError ? `<div class="warning-box" role="status">${this._world ? "Live status unavailable. Showing the last snapshot." : "Live status unavailable."} <button class="secondary" data-action="refresh-world">Retry live status</button></div>` : ""}
      <p class="rule-status" data-tone="${tone}" role="status">${escapeHtml(this._ruleSummary(rule, { includeActual: true }))}</p>
      ${inactiveGroup ? "" : deviceRows}
      <section class="rule-detail-section"><h2>${conditionHeading}</h2>
        ${showStatusExplanation ? `<p>${escapeHtml(explainRuleStatus(rule))}</p>` : ""}
        ${conditions.length || rule.title !== heading ? renderDetailValues([...conditions, ...(rule.title !== heading ? [["Rule", rule.title]] : [])]) : ""}
        ${!conditions.length ? `<p>${escapeHtml(describeCondition(rule))}</p>` : ""}
        ${rule.blocked_by?.length ? `<div class="actions">${rule.blocked_by.map(id => this._ruleLink(id)).join("")}</div>` : ""}
      </section>
      ${inactiveGroup ? `<details class="rule-disclosure" data-key="inactive-devices">
        <summary>${rule.targets.length} devices${unavailable.length ? ` · ${unavailable.length} unavailable` : ""}</summary>
        ${deviceRows}
      </details>` : ""}
      ${this._renderRuleAlerts(rule)}
      <details class="rule-disclosure" data-key="${technicalKey}" data-focus-key="${technicalKey}">
        <summary data-focus-key="${technicalKey}:summary">Technical details</summary>
        ${renderDetailValues([["Rule ID", rule.id], ...(conditions.length ? [["Condition", describeCondition(rule)]] : []), ["Outputs", describeIntent(rule)], ...rawConditions])}
        ${rule.targets.map(target => this._renderTargetTechnical(target)).join("")}
        ${rule.history.length ? `<details class="rule-disclosure" data-key="${historyKey}" data-focus-key="${historyKey}"><summary data-focus-key="${historyKey}:summary">Recent reconciliation decisions</summary><ul class="evidence-list">${rule.history.map(item => `<li>${escapeHtml(item.reason || item.status || (item.kind || "Service plan recorded").replaceAll("_", " "))}</li>`).join("")}</ul></details>` : ""}
        ${editorError ? `<p class="muted">${escapeHtml(editorError)}</p>` : ""}
        <div class="actions"><button class="secondary small" data-action="show-yaml-rule">View source</button>${editorError ? "" : `<button class="secondary small" data-action="edit-section" data-section="conditions">Change when this applies</button><button class="secondary small" data-action="edit-section" data-section="targets">Change desired state</button><button class="secondary small" data-action="edit-section" data-section="hold">Change how long it stays active</button><button class="secondary small" data-action="edit-section" data-section="enabled">Enable or disable this rule</button>`}</div>
      </details>
      <div class="rule-detail-actions"><button data-action="edit-rule">${editorError && !this._availableGuidedFields().length ? "Edit YAML" : "Edit rule"}</button></div>
    </article>`;
  }

  _ruleIsActive(rule) {
    return rule.enabled !== false && !rule.paused && Boolean(rule.active || rule.active_intent_count || ["active", "held", "lingering"].includes(rule.phase));
  }

  _displayState(entityId, value) {
    const state = readableScalar(value);
    const deviceClass = this._hass?.states?.[entityId]?.attributes?.device_class;
    if (entityId.startsWith("binary_sensor.") && (state === "on" || state === "off")) {
      if (deviceClass === "motion") return state === "on" ? "Detected" : "No motion";
      if (deviceClass === "occupancy" || deviceClass === "presence") return state === "on" ? "Occupied" : "Unoccupied";
      if (["door", "garage_door", "opening", "window"].includes(deviceClass)) return state === "on" ? "Open" : "Closed";
    }
    return capitalize(state.replaceAll("_", " "));
  }

  _conditionExpected(item) {
    if (!item.expected || item.expected.startsWith("{") || item.expected.startsWith("[")) return "";
    return this._displayState(item.entity, item.expected);
  }

  _targetActual(target) {
    const state = this._hass?.states?.[target.id];
    const actual = target.actual ?? state;
    if (actual != null && typeof actual === "object") return actual;
    return { state: actual, attributes: state?.state === actual ? state?.attributes : undefined };
  }

  _brightnessPercent(value) {
    const scalar = value?.brightness_pct ?? value?.brightness;
    if (typeof scalar !== "number" && (typeof scalar !== "string" || !scalar.trim())) return null;
    const percent = Number(scalar) * (value.brightness_pct == null ? 100 / 255 : 1);
    return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? `${Math.round(percent)}%` : null;
  }

  _targetState(target, value, { expected = false } = {}) {
    if (value == null) return "";
    const state = typeof value === "object" ? value.state : value;
    const attributes = typeof value === "object" ? (value.attributes || value) : {};
    const brightness = this._brightnessPercent(attributes);
    if (brightness && (state === "on" || state === true || (expected && state == null))) {
      return expected ? brightness : `On at ${brightness}`;
    }
    const fields = ["temperature", "percentage", "position", "volume_level", "mode"];
    const field = fields.find(key => attributes[key] != null);
    if (expected && field && (state == null || state === "on" || state === true)) {
      if (field === "temperature") return `${attributes[field]}°`;
      if (field === "percentage" || field === "position") return `${attributes[field]}%`;
      if (field === "volume_level" && Number.isFinite(Number(attributes[field]))) return `${Math.round(Number(attributes[field]) * 100)}% volume`;
      return this._displayState(target.id, attributes[field]);
    }
    if (state != null && state !== "unknown" && state !== "") return this._displayState(target.id, state);
    return expected && Object.keys(attributes).length ? formatValue(attributes) : "";
  }

  _targetHealth(target) {
    const projection = target.projection || {};
    const runtime = projection.reconciliation || {};
    const state = this._targetActual(target).state;
    if (state === "unavailable") return "unavailable";
    if (projection.manual_override) return "manual";
    if (projection.policy_denial || runtime.policy_denial) return "blocked";
    if (runtime.retry) return "retry";
    if (runtime.shadow) return "shadow";
    if (projection.dismissed_rule_ids?.length) return "dismissed";
    if (runtime.pending_drift) return "drift";
    if (runtime.transition_suppressed) return "transition";
    if (state == null || state === "unknown" || state === "") return "unknown";
    if (projection.plan_match === "match") return "match";
    if (projection.plan_match === "mismatch") return "mismatch";
    return "unknown";
  }

  _targetStatus(target) {
    const actual = this._targetState(target, this._targetActual(target)) || "State unknown";
    const expected = this._targetState(target, target.projection?.desired, { expected: true });
    const health = this._targetHealth(target);
    const qualifiers = {
      manual: "manual control", blocked: "blocked by target policy", retry: "retrying", shadow: "shadow mode",
      dismissed: "rules dismissed", drift: "checking change", transition: "transition in progress", match: "as expected",
    };
    if (qualifiers[health]) return `${actual} · ${qualifiers[health]}`;
    if (expected) return `${actual} · expected ${expected}${health === "unknown" && actual !== "State unknown" ? " · unconfirmed" : ""}`;
    return health === "unknown" && actual !== "State unknown" ? `${actual} · match unconfirmed` : actual;
  }

  _ruleSummary(rule, { includeActual = false } = {}) {
    const { targets } = rule;
    if (rule.enabled === false || rule.paused || rule.error || rule.blocked_by?.length || !rule.statusKnown) return rule.phaseText;
    if (!this._ruleIsActive(rule)) {
      if (rule.for_remaining_ms != null) return `Waiting · starts ${formatRemaining(rule.for_remaining_ms)} if conditions stay true`;
      const condition = rule.definition?.while ?? rule.definition?.observe ?? rule.definition?.when;
      const [evidence] = rule.presentation.evidence;
      const simple = evidence && condition && typeof condition === "object" && Object.keys(condition).length === 1 && Object.hasOwn(condition, evidence.entity);
      const expected = simple ? this._conditionExpected(evidence) : "";
      const waiting = expected ? `Waiting for ${this._friendlyName(evidence.entity)} · ${expected}` : rule.phaseText;
      if (includeActual && expected && targets.length > 1) return `Waiting for ${expected}`;
      const actual = includeActual && targets.length === 1 && this._targetState(targets[0], this._targetActual(targets[0]));
      return actual ? `${actual} · ${waiting.charAt(0).toLowerCase()}${waiting.slice(1)}` : waiting;
    }
    if (targets.length === 1) return this._targetStatus(targets[0]);
    if (!targets.length) return rule.phaseText;
    const results = targets.map(target => this._targetHealth(target));
    const matching = results.filter(result => result === "match").length;
    const unavailable = results.filter(result => result === "unavailable").length;
    const unknown = results.filter(result => result === "unknown").length;
    const other = targets.length - matching - unavailable - unknown;
    return [
      `${matching} of ${targets.length} match`,
      unavailable ? `${unavailable} unavailable` : "",
      unknown ? `${unknown} unconfirmed` : "",
      other ? `${other} to check` : "",
    ].filter(Boolean).join(" · ");
  }

  _ruleLink(ruleId) {
    const authored = this._uniqueRules().filter(rule => rule.id === ruleId || String(ruleId).startsWith(`${rule.id}:`)).sort((a, b) => b.id.length - a.id.length)[0];
    return authored ? `<button class="link-button" data-rule-id="${escapeHtml(authored.id)}">${escapeHtml(authored.reason || authored.id)}</button>` : escapeHtml(ruleId || "Manual override");
  }

  _renderTargetExplanation(target, showName = true) {
    const projection = target.projection || {};
    const status = this._targetHealth(target);
    const manual = projection.manual_override;
    const entityState = this._hass?.states?.[target.id];
    const unavailableSince = status === "unavailable" && entityState?.state === "unavailable" && entityState.last_changed;
    const explanation = manual ? targetExplanation({ manual_override: manual })
      : ["match", "mismatch", "unavailable", "unknown"].includes(status) ? "" : targetExplanation(projection);
    return `<article class="rule-target" data-key="target:${escapeHtml(target.id)}">
      ${showName ? `<h3>${escapeHtml(target.title)}</h3><p>${escapeHtml(this._targetStatus(target))}</p>` : ""}
      ${unavailableSince ? `<p>Unavailable since ${escapeHtml(formatTimestamp(unavailableSince))}</p>` : ""}
      ${explanation ? `<p>${escapeHtml(explanation)}</p>` : ""}
      ${manual ? `<p>${escapeHtml(manual.revealed_after_withdrawal ? `If you resume now, rules would request ${this._targetState(target, manual.revealed_after_withdrawal.value, { expected: true })}.` : "There is no active rule request to resume.")}</p><button class="secondary" data-action="clear-override" data-target="${escapeHtml(target.id)}" data-focus-key="resume:${escapeHtml(target.id)}" ${this._busy ? "disabled" : ""}>Resume rule control now</button>` : ""}
      <button class="link-button" data-action="open-entity" data-entity-id="${escapeHtml(target.id)}" data-focus-key="device:${escapeHtml(target.id)}">Open in Home Assistant</button>
    </article>`;
  }

  _renderTargetTechnical(target) {
    const projection = target.projection || {};
    const fields = (projection.fields || []).map(field => `<li><strong>${escapeHtml(field.field)}: ${escapeHtml(formatValue(field.value))}</strong><span>Set by ${this._ruleLink(field.provider?.rule_id)}${field.provider?.authority ? ` · ${escapeHtml(field.provider.authority)} authority` : ""}</span>${(field.modifiers || []).map(item => `<span>${escapeHtml(item.operation)} ${escapeHtml(formatValue(item.value))} from ${this._ruleLink(item.rule_id)}</span>`).join("")}${(field.losing_providers || []).length ? `<span>Overrides ${field.losing_providers.map(item => this._ruleLink(item.rule_id)).join(", ")}</span>` : ""}</li>`).join("");
    return `<section class="rule-detail-section" data-key="target-technical:${escapeHtml(target.id)}">
      <h3>${escapeHtml(target.title)}</h3>
      ${renderDetailValues([["Entity", target.id], ["This rule requests", target.requested || "See rule source"], ["Resolved desired state", projection.desired == null ? "No active desired state reported" : formatValue(projection.desired)], ["Actual Home Assistant state", formatValue(target.actual ?? this._targetActual(target).state)]])}
      <p>${escapeHtml(targetExplanation(projection))}</p>
      ${fields ? `<ul class="evidence-list">${fields}</ul>` : ""}
      <button class="link-button" data-action="open-entity" data-entity-id="${escapeHtml(target.id)}" data-focus-key="device-technical:${escapeHtml(target.id)}">Open in Home Assistant</button>
    </section>`;
  }

  _renderCompetingRules(rule) {
    const modified = rule.targets.flatMap(target => (target.projection?.fields || []).filter(field => field.modifiers?.length).map(field => ({target, field})));
    if (!modified.length && !rule.competing.length) return "";
    const contributors = new Set(modified.flatMap(({field}) => [field.provider?.rule_id, ...field.modifiers.map(item => item.rule_id)]));
    const others = rule.competing.filter(item => !contributors.has(item.rule_id || item.id));
    const fieldValue = (target, field, value) => this._targetState(target, { [field]: value }, { expected: true });
    const operationLabels = { cap: "Limit to", floor: "At least", offset: "Adjust by", multiply: "Multiply by" };
    const changes = modified.map(({target, field}) => {
      const result = fieldValue(target, field.field, field.value);
      const provider = this._uniqueRules().find(item => field.provider?.rule_id === item.id || field.provider?.rule_id?.startsWith(`${item.id}:`));
      const definition = provider?.definition;
      const emit = [definition?.emit].flat().find(item => item?.target === target.id);
      const requested = definition?.intent?.[target.id]?.[field.field] ?? emit?.set?.[field.field];
      const baseline = requested == null || typeof requested === "object" ? "Sets the starting value" : fieldValue(target, field.field, requested);
      return `<section class="rule-detail-section"><h2>Why ${escapeHtml(result)}?${rule.targets.length > 1 ? ` <small>${escapeHtml(target.title)}</small>` : ""}</h2><dl class="detail-values">
        ${field.provider ? `<div><dt>${this._ruleLink(field.provider.rule_id)}</dt><dd>${escapeHtml(baseline)}</dd></div>` : ""}
        ${field.modifiers.map(item => `<div><dt>${this._ruleLink(item.rule_id)}</dt><dd>${escapeHtml(operationLabels[item.operation] || item.operation)} ${escapeHtml(item.operation === "multiply" ? readableScalar(item.value) : fieldValue(target, field.field, item.value))}</dd></div>`).join("")}
      </dl></section>`;
    }).join("");
    const labels = { winning: "Sets the value", losing: "Active", blocked: "Blocked", dismissed: "Manually dismissed" };
    return changes + (others.length ? `<section class="rule-detail-section"><h2>Other rules affecting these devices</h2><dl class="detail-values">${others.map(item => `<div><dt>${this._ruleLink(item.rule_id || item.id)}</dt><dd>${escapeHtml(labels[item.state] || "Active")}</dd></div>`).join("")}</dl></section>` : "");
  }

  _renderRuleAlerts(rule) {
    const alerts = sortAlerts((this._world?.alerts || []).filter(alert => alert.rule_id === rule.id || alert.rule_id?.startsWith(`${rule.id}:`)));
    if (!alerts.length) return "";
    const labels = { firing: "Firing", pending: "Pending", inactive: "Inactive", resolved: "Resolved" };
    return `<section class="rule-detail-section"><h2>Alerts</h2><dl class="detail-values">${alerts.map(alert => {
      const title = escapeHtml(alert.summary || alert.name || "Alert");
      const state = labels[alert.state] || "Status unavailable";
      return `<div><dt>${alert.instance_id ? `<button class="link-button" data-action="open-alert-detail" data-instance-id="${escapeHtml(alert.instance_id)}">${title}</button>` : title}</dt><dd>${state}${alert.evaluation_status === "stale" ? " · stale evaluation" : ""}</dd></div>`;
    }).join("")}</dl></section>`;
  }
