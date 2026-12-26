  _renderEditor() {
    if (this._editorMode === "document") return this._renderDocumentEditor();
    if (this._editorMode === "partial") return this._renderGuidedFields();
    if (this._editorMode === "yaml") return this._renderYamlRuleEditor();
    if (!this._selectedRuleForm) return this._renderOverview();
    return this._renderVisualEditor();
  }

  _renderVisualEditor() {
    const form = this._selectedRuleForm;
    const isNew = this._selectedRuleId === "__new__";
    const alerts = [form.alert, ...(form.alerts || [])].filter(Boolean);
    const hasTarget = form.intents.some(intent => intent.target.trim());
    const showTargets = isNew || hasTarget || (!alerts.length && !form.effects.length);
    const target = form.intents.length === 1 ? form.intents[0].target : "";
    const title = isNew ? "New rule" : `Edit ${target ? this._friendlyName(target) : this._shortRuleTitle(form.id || "rule", form.reason)}`;
    const when = !isNew && this._renderWhenShortcut(form);
    const brightness = !isNew && this._renderBrightnessShortcut(form);
    const source = this._visualRuleSource();
    const settings = `<section class="form-card" data-edit-section="enabled">
      <h3>Rule settings</h3>
      <div class="form-grid">
        ${inputField("ID", "id", form.id, "new-rule", "Rule ID used for status, history, and switches")}
        ${selectField("Enabled", "enabled", String(form.enabled), [["true", "Enabled"], ["false", "Disabled"]])}
        ${inputField("Reason", "reason", form.reason, "Turn on the sofa lamp when the room is occupied", "Shown in explanations")}
      </div>
    </section>`;
    const alertControls = `<section class="form-card">
      <div class="section-title"><h3>Alerts</h3><button class="secondary" data-action="add-alert" ${alerts.length >= 16 ? "disabled" : ""}>Add Alert</button></div>
      ${alerts.map((alert, index) => this._renderAlertForm(alert, index)).join("")}
    </section>`;
    const effectControls = `<section class="form-card">
      <div class="section-title"><h3>Effects</h3><button class="secondary" data-action="add-effect">Add Effect</button></div>
      ${form.effects.map((effect, index) => this._renderEffect(effect, index)).join("")}
    </section>`;
    return `
      <section class="card visual-editor editor-stack" data-form-root aria-label="Visual rule editor">
        ${this._renderEditBack()}
        <h2 class="editor-heading">${deviceIcon(target)}${escapeHtml(title)}</h2>
        ${isNew ? this._renderRuleRecipes() + settings : ""}
        ${when || this._renderConditionSettings(form)}
        ${showTargets ? brightness || this._renderTargetSettings(form) : ""}
        ${!showTargets && alerts.length ? alertControls : ""}
        ${!showTargets && form.effects.length ? effectControls : ""}
        <details class="advanced editor-disclosure" data-focus-key="editor-yaml" data-editor-disclosure="yaml">
          <summary>View YAML</summary>
          <p>Guided edits reformat YAML and may remove comments. Edit YAML directly to keep the source formatting.</p>
          <pre data-rule-source>${escapeHtml(source ?? "Fix the draft fields to see its YAML.")}</pre>
          <div class="actions">
            <button class="secondary small" data-action="show-yaml-rule" ${source === null ? "disabled" : ""}>Edit YAML</button>
            <button class="secondary small" data-action="show-document">Document YAML</button>
          </div>
        </details>
        <details class="advanced editor-disclosure" data-focus-key="editor-options" data-editor-disclosure="rule-options">
          <summary>Advanced</summary>
          <div class="editor-stack">
            ${when ? this._renderConditionSettings(form, true) : ""}
            ${brightness || !showTargets ? this._renderTargetSettings(form, Boolean(brightness)) : ""}
            ${isNew ? "" : settings}
            <section class="form-card">
              <h3>Organisation</h3>
              <label class="field"><span>Notes</span><textarea class="small-textarea" data-field="notes" data-focus-key="field-notes" name="notes">${escapeHtml(form.notes)}</textarea></label>
              <div class="form-grid">${inputField("Labels", "labels", form.labels, "living-room, lighting", "Comma-separated")}${inputField("Group", "group", form.group, "living-room-lighting")}${inputField("Profile", "profile", form.profile, "settled")}</div>
            </section>
            <section class="form-card" data-edit-section="hold">
              <h3>Timing</h3>
              ${selectField("Keep behavior", "holdMode", form.holdMode, [["none", "No hold"], ["after", "Keep for duration"], ["until_for", "Until condition stays true"], ["while_after", "While condition, then duration"]])}
              ${this._renderHold(form)}
              ${inputField("Activate after", "after", form.after, "5m", "Optional dwell before first activation")}
            </section>
            ${showTargets || !alerts.length ? alertControls : ""}
            ${showTargets || !form.effects.length ? effectControls : ""}
            <section class="form-card"><h3>Resolution</h3><div class="form-grid">${selectField("Authority", "authority", form.authority, [["sensor", "Sensor"], ["automation", "Automation"], ["user", "User"]])}${inputField("Confidence", "confidence", form.confidence, "0.8")}</div></section>
          </div>
        </details>
      </section>
    `;
  }

  _visualRuleSource() {
    try {
      return this._formEdited ? stringifyRule(this._selectedRuleForm) : this._selectedRuleContents;
    } catch {
      return null;
    }
  }

  _syncEditorShortcuts(target, conditionIndex, intentIndex, fieldIndex) {
    const root = target.closest("[data-form-root]");
    if (!root) return;
    const when = root.querySelector('[data-editor-shortcut="when"]');
    if (when && conditionIndex === 0 && target.dataset.conditionField === "value") {
      if (target === when) root.querySelector('[data-focus-key="condition-0-value"]').value = target.value;
      else when.value = target.value;
    }

    const range = root.querySelector('[data-editor-shortcut="brightness"]');
    if (!range || intentIndex !== 0 || fieldIndex !== nearestIndex(range, "fieldIndex") || target.dataset.intentFieldRow !== "value") return;
    if (target === range) root.querySelector(`[data-focus-key="intent-0-field-${fieldIndex}-value"]`).value = range.value;
    else {
      const value = this._wholeBrightnessPercent(target.value);
      range.closest(".editor-range").hidden = value === null;
      if (value !== null) range.value = value;
    }
    range.setAttribute("aria-valuetext", `${range.value} percent`);
    range.previousElementSibling.querySelector("output").textContent = `${range.value}%`;
  }

  _renderWhenShortcut(form) {
    if (form.conditionMode !== "all" || form.conditions.length !== 1) return "";
    const condition = form.conditions[0];
    if (condition.operator !== "is") return "";
    const attributes = this._hass?.states?.[condition.entity]?.attributes;
    let options;
    if (condition.entity.startsWith("binary_sensor.")) {
      const motion = attributes?.device_class === "motion" || (!attributes?.device_class && /(?:^|_)motion(?:_|$)/.test(condition.entity.split(".")[1]));
      options = [["on", motion ? "Motion detected" : "On"], ["off", motion ? "No motion" : "Off"]];
    } else if (/^(input_select|select)\./.test(condition.entity) && Array.isArray(attributes?.options)) {
      options = attributes.options.map(value => [value, value]);
    }
    if (!options?.some(([value]) => value === condition.value)) return "";
    return `<label class="field editor-control" data-edit-section="conditions" data-condition-index="0">
      <span>When <small>${escapeHtml(this._friendlyName(condition.entity))}</small></span>
      <select data-editor-shortcut="when" data-condition-field="value" data-focus-key="when-shortcut">
        ${options.map(([value, name]) => `<option value="${escapeHtml(value)}" ${condition.value === value ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
      </select>
    </label>`;
  }

  _renderBrightnessShortcut(form) {
    if (form.intents.length !== 1) return "";
    const intent = form.intents[0];
    if (!intent.target.startsWith("light.") || intent.fields.length > 2) return "";
    const index = intent.fields.findIndex(field => field.name === "brightness_pct");
    if (index < 0 || !intent.fields.every((field, fieldIndex) => field.operator === "value" && (
      fieldIndex === index || (field.name === "state" && ["on", "true"].includes(field.value))
    ))) return "";
    const value = this._wholeBrightnessPercent(intent.fields[index].value);
    if (value === null) return "";
    return `<div class="editor-control editor-range" data-edit-section="targets" data-intent-index="0" data-field-index="${index}">
      <div class="editor-range-head"><label for="editor-brightness">Set brightness</label><output for="editor-brightness" aria-hidden="true">${value}%</output></div>
      <input id="editor-brightness" type="range" min="0" max="100" step="1" value="${value}" aria-valuetext="${value} percent" data-editor-shortcut="brightness" data-intent-field-row="value" data-focus-key="brightness-shortcut">
    </div>`;
  }

  _wholeBrightnessPercent(raw) {
    const value = Number(raw);
    return /^(?:0|[1-9]\d*)(?:\.0+)?$/.test(raw.trim()) && value <= 100 ? value : null;
  }

  _renderConditionSettings(form, hasShortcut = false) {
    return `<section class="form-card" ${hasShortcut ? "" : 'data-edit-section="conditions"'}>
      <div class="section-title"><h3>${hasShortcut ? "Conditions" : "When"}</h3>${selectField("Condition matching", "conditionMode", form.conditionMode, [["all", "All conditions"], ["any", "Any condition"], ["none", "None match"], ["not", "Not first condition"]])}</div>
      <div class="rows">${form.conditions.map((condition, index) => this._renderCondition(condition, index, "condition")).join("")}</div>
      <button class="secondary" data-action="add-condition">Add Condition</button>
    </section>`;
  }

  _renderTargetSettings(form, hasShortcut = false) {
    const groups = [];
    const cohorts = new Map();
    for (const [index, intent] of form.intents.entries()) {
      const {target, fields, ...application} = intent;
      const domain = target.split(".")[0];
      const isSwitch = ["switch", "input_boolean"].includes(domain);
      const isSelect = ["select", "input_select"].includes(domain);
      const fieldIndex = fields.findIndex(field => field.operator === "value" && (
        isSwitch ? field.name === "state" && ["on", "off"].includes(field.value)
          : isSelect && field.name === "option" && (field.valueType ?? "string") === "string"
      ));
      if (form.intents.length === 1 || fieldIndex < 0) {
        groups.push({members: [index]});
        continue;
      }
      const kind = isSwitch ? "switch" : "select";
      const key = JSON.stringify([kind, fields.map(({name, operator, value, valueType}) => [name, operator, value, valueType]), application]);
      const cohort = this._targetGroupCohorts.get(intent);
      if (!cohorts.has(cohort)) cohorts.set(cohort, new Map());
      const matches = cohorts.get(cohort);
      if (!matches.has(key)) {
        const group = {kind, fieldIndex, members: []};
        matches.set(key, group);
        groups.push(group);
      }
      matches.get(key).members.push(index);
    }
    // Keep an edited group or exception independent of other existing groups in this draft.
    for (const group of groups) {
      for (const index of group.members) this._targetGroupCohorts.set(form.intents[index], group);
    }
    return `<section class="form-card target-settings" ${hasShortcut ? "" : 'data-edit-section="targets"'}>
      <div class="section-title"><h3>Targets</h3><button class="secondary" data-action="add-intent">Add Target</button></div>
      ${groups.map(group => group.kind ? this._renderTargetGroup(form.intents, group)
        : this._renderIntent(form.intents[group.members[0]], group.members[0])).join("")}
    </section>`;
  }

  _renderTargetGroup(intents, {kind, fieldIndex, members}) {
    const first = members[0];
    const targets = members.map(index => intents[index]);
    const field = targets[0].fields[fieldIndex];
    const open = targets.some(intent => this._openTargetIntents.has(intent));
    const label = members.length === 1 ? this._friendlyName(targets[0].target) : `${members.length} ${kind === "switch" ? "switches" : "selectors"}`;
    const options = kind === "switch" ? [["on", "Turn on"], ["off", "Turn off"]]
      : this._commonTargetOptions(targets, field.value);
    const attributes = `data-target-group-value data-focus-key="target-group-${first}-value" aria-label="${escapeHtml(`Change ${label}`)}"`;
    return `<section class="target-group" data-key="target-group:${first}" data-target-group="${members.join(",")}" data-group-field="${fieldIndex}">
      <div class="target-group-row">
        <button class="target-group-toggle secondary" data-action="toggle-target-group" data-focus-key="target-group-${first}-toggle" aria-expanded="${open}" aria-controls="target-group-${first}-members">${escapeHtml(label)}</button>
        ${options.length ? `<select ${attributes}>${options.map(([value, name]) => `<option value="${escapeHtml(value)}" ${field.value === value ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}</select>`
          : `<label class="target-group-option"><span>Set to</span><input ${attributes} value="${escapeHtml(field.value)}"></label>`}
      </div>
      <div id="target-group-${first}-members" class="target-group-members" ${open ? "" : "hidden"}>
        ${open ? members.map(index => this._renderIntent(intents[index], index)).join("") : ""}
      </div>
    </section>`;
  }

  _commonTargetOptions(targets, current) {
    const lists = targets.map(intent => this._hass?.states?.[intent.target]?.attributes?.options);
    if (!lists.every(Array.isArray) || !lists[0].length) return [];
    const choices = lists[0].filter(option => typeof option === "string" && lists.every(list => list.includes(option)));
    if (!choices.includes(current)) return [];
    return [...new Set(choices)].map(option => [option, `Set to ${capitalize(option)}`]);
  }

  _renderAlertForm(alert, alertIndex) {
    return `<div class="subcard" data-alert-form data-alert-index="${alertIndex}">
      <div class="section-title"><h3>Alert ${alertIndex + 1}</h3><button class="secondary small" data-action="remove-alert" data-alert-index="${alertIndex}">Remove</button></div>
      <div class="form-grid">${inputField("Name", "alertName", alert.name, "FreezerTemperatureHigh")}${selectField("Severity", "alertSeverity", alert.severity, [["info", "Info"], ["warning", "Warning"], ["critical", "Critical"]])}${inputField("Summary", "alertSummary", alert.summary, "Freezer is too warm")}${inputField("Description", "alertDescription", alert.description, "Check the freezer door", "Optional Notification context")}${selectField("Observation", "alertMode", alert.mode, [["state", "State: resolve when condition stops"], ["pulse", "Pulse: resolve after duration"]])}${alert.mode === "pulse" ? inputField("Resolve after", "alertResolveAfter", alert.resolveAfter, "5m", "Required for pulse Alerts") : inputField("Pending for", "alertFor", alert.for, "5m", "Optional time before firing")}${inputField("Stale after", "alertStaleAfter", alert.staleAfter, "2m")}${inputField("Labels", "alertLabels", alert.labels, "area=kitchen, category=appliance", "Comma-separated key=value pairs")}</div>
      <div class="section-title"><h3>Escalations</h3><button class="secondary small" data-action="add-alert-escalation" data-alert-index="${alertIndex}" ${alert.escalations.length >= 3 ? "disabled" : ""}>Add escalation</button></div>
      <div class="rows">${alert.escalations.map((step, index) => `<div class="row alert-escalation" data-alert-escalation-index="${index}"><label><span>After</span><input data-alert-escalation-field="after" data-focus-key="alert-${alertIndex}-escalation-${index}-after" value="${escapeHtml(step.after)}" placeholder="30m"></label><label><span>Severity</span><select data-alert-escalation-field="severity" data-focus-key="alert-${alertIndex}-escalation-${index}-severity">${[["warning", "Warning"], ["critical", "Critical"]].map(([value, label]) => `<option value="${value}" ${step.severity === value ? "selected" : ""}>${label}</option>`).join("")}</select></label><button class="icon secondary" data-action="remove-alert-escalation" data-alert-index="${alertIndex}" data-index="${index}" aria-label="Remove Alert escalation">×</button></div>`).join("")}</div>
    </div>`;
  }

  _renderCondition(condition, index, prefix) {
    const friendlyName = this._friendlyName(condition.entity);
    return `
      <div class="row condition-row" data-${prefix}-index="${index}">
        ${this._renderEntityPicker(friendlyName && friendlyName !== condition.entity ? friendlyName : "Entity", condition.entity, `${prefix}-${index}-entity`, `data-${prefix}-field="entity"`, "binary_sensor.room_presence")}
        <label><span>Operator</span>${operatorSelect(`data-${prefix}-field="operator" data-focus-key="${prefix}-${index}-operator"`, condition.operator)}</label>
        <label><span>Value</span><input data-${prefix}-field="value" data-focus-key="${prefix}-${index}-value" value="${escapeHtml(condition.value)}" placeholder="on"></label>
         <button class="icon secondary" data-action="remove-${prefix}" data-index="${index}" aria-label="Remove ${prefix}">×</button>
      </div>
    `;
  }

  _renderHold(form) {
    if (form.holdMode === "none") return `<div class="empty inline-empty">Rule withdraws as soon as When stops matching.</div>`;
    if (form.holdMode === "after") return `<div class="form-grid single">${inputField("Keep active for", "holdAfter", form.holdAfter, "5m")}</div>`;
    const condition = { entity: form.holdEntity, operator: form.holdOperator, value: form.holdValue };
    const extra = form.holdMode === "until_for" ? inputField("Must stay true for", "holdFor", form.holdFor, "15m") : inputField("Then keep active for", "holdAfter", form.holdAfter, "5m");
    return `${this._renderCondition(condition, 0, "hold")}<div class="form-grid single">${extra}</div>`;
  }

  _renderIntent(intent, index) {
    const friendlyName = this._friendlyName(intent.target);
    const applicationOpen = this.shadowRoot.querySelector(`details[data-focus-key="intent-${index}-application"]`)?.open;
    return `
      <div class="subcard" data-key="intent:${index}" data-intent-index="${index}">
        <div class="subcard-head">
           ${this._renderEntityPicker(friendlyName && friendlyName !== intent.target ? friendlyName : "Target", intent.target, `intent-${index}-target`, 'data-intent-field="target"', "light.office", "target-field")}
           <button class="icon secondary" data-action="remove-intent" data-index="${index}" aria-label="Remove target">×</button>
        </div>
        <div class="rows compact">${intent.fields.map((field, fieldIndex) => this._renderIntentField(field, index, fieldIndex)).join("")}</div>
        <button class="secondary small" data-action="add-intent-field" data-index="${index}">Add Field</button>
        <details class="advanced" data-focus-key="intent-${index}-application" ${applicationOpen ? "open" : ""}><summary>Application options</summary>
          <div class="form-grid">
            ${intentInputField("Assert transition", "transitionAssert", intent.transitionAssert, "2s", "Used when asserting an existing target", index)}
            ${intentInputField("Change transition", "transitionChange", intent.transitionChange, "5s", "Used for value changes", index)}
            ${intentInputField("Withdraw transition", "transitionWithdraw", intent.transitionWithdraw, "7s", "Used when turning off", index)}
            ${intentInputField("TTL", "ttl", intent.ttl, "30s", "", index)}
            ${intentInputField("Detected override TTL", "manualOverrideTtl", intent.manualOverrideTtl, "30m", "How long detected user changes override this Rule", index)}
            ${intentInputField("Easing", "easing", intent.easing, "linear", "", index)}
          </div>
        </details>
      </div>
    `;
  }

  _renderIntentField(field, intentIndex, fieldIndex) {
    return `
      <div class="row field-row" data-intent-index="${intentIndex}" data-field-index="${fieldIndex}">
        <label><span>Field</span><input data-intent-field-row="name" data-focus-key="intent-${intentIndex}-field-${fieldIndex}-name" value="${escapeHtml(field.name)}" placeholder="brightness_pct"></label>
        <label><span>Mode</span>${fieldOperatorSelect(field.operator, `intent-${intentIndex}-field-${fieldIndex}-operator`)}</label>
        <label><span>Value</span><input data-intent-field-row="value" data-focus-key="intent-${intentIndex}-field-${fieldIndex}-value" value="${escapeHtml(field.value)}" placeholder="70"></label>
         <button class="icon secondary" data-action="remove-intent-field" data-intent-index="${intentIndex}" data-field-index="${fieldIndex}" aria-label="Remove field">×</button>
      </div>
    `;
  }

  _renderEffect(effect, index) {
    return `
      <div class="subcard" data-effect-index="${index}">
        <div class="subcard-head">
          <label class="target-field"><span>Service</span><input data-effect-field="service" data-focus-key="effect-${index}-service" value="${escapeHtml(effect.service)}" placeholder="notify.mobile_app_phone"></label>
           <button class="icon secondary" data-action="remove-effect" data-index="${index}" aria-label="Remove effect">×</button>
        </div>
        <div class="form-grid">
          <label class="field"><span>Target JSON</span><textarea class="small-textarea mono" data-effect-field="target" data-focus-key="effect-${index}-target" placeholder='{"entity_id":"light.office"}'>${escapeHtml(effect.target)}</textarea></label>
          <label class="field"><span>Data JSON</span><textarea class="small-textarea mono" data-effect-field="data" data-focus-key="effect-${index}-data" placeholder='{"message":"Office occupied"}'>${escapeHtml(effect.data)}</textarea></label>
        </div>
      </div>
    `;
  }

  _renderGuidedFields() {
    const controls = this._availableGuidedFields().map((field, index) => {
      const value = this._guidedValues.get(index) ?? field.value;
      const attrs = `data-guided-field="${index}" data-focus-key="guided-${index}" ${this._busy ? "disabled" : ""}`;
      const choices = field.kind === "bool" ? [["true", "Enabled"], ["false", "Disabled"]]
        : field.kind.startsWith("state-") ? [["on", "On"], ["off", "Off"]] : null;
      const control = choices
        ? `<select ${attrs}>${choices.map(([key, label]) => `<option value="${key}" ${value === key ? "selected" : ""}>${label}</option>`).join("")}</select>`
        : `<input ${attrs} ${field.kind === "int" ? `type="number" min="0" max="${field.maximum}" required` : ""} value="${escapeHtml(value)}">`;
      return `<label class="field"><span>${escapeHtml(field.label)}</span>${control}</label>`;
    });
    return `
      <section class="card editor-stack" aria-labelledby="guided-heading">
        ${this._renderEditBack()}
        <div class="card-header">
          <h2 id="guided-heading">Edit rule fields</h2>
          <button class="secondary small" data-action="guided-document" ${this._busy ? "disabled" : ""}>Document YAML</button>
        </div>
        <div class="form-grid" data-guided-fields>${controls.join("")}</div>
      </section>
    `;
  }

  _renderYamlRuleEditor() {
    const guided = this._visualModeError && !this._dirty && this._availableGuidedFields().length;
    return `
      <section class="card editor">
        ${this._renderEditBack()}
        <div class="card-header">
          <h2 id="rule-yaml-heading">Rule YAML</h2>
          <div class="actions">${guided ? `<button class="secondary small" data-action="show-guided-fields">Edit rule fields</button>` : `<button class="secondary small" data-action="show-visual-rule">Guided editor</button>`}<button class="secondary small" data-action="show-document">Document YAML</button></div>
        </div>
        ${this._visualModeError ? `<div class="warning-box">${escapeHtml(this._visualModeError)}</div>` : ""}
        <textarea class="yaml-editor" aria-labelledby="rule-yaml-heading" data-focus-key="rule-yaml" spellcheck="false">${escapeHtml(this._selectedRuleContents)}</textarea>
      </section>
    `;
  }

  _renderDocumentEditor() {
    return `
      <section class="card editor">
        ${this._renderEditBack()}
        <h2 id="document-yaml-heading">Document YAML</h2>
        <textarea class="yaml-editor" aria-labelledby="document-yaml-heading" data-focus-key="document-yaml" spellcheck="false">${escapeHtml(this._contents)}</textarea>
      </section>
    `;
  }

  _renderEditBack() {
    const destination = this._selectedRuleId && this._selectedRuleId !== "__new__" ? "detail" : "overview";
    return `<div class="edit-back"><button class="secondary" data-action="leave-edit" data-destination="${destination}">${destination === "detail" ? "Back to rule" : "All rules"}</button></div>`;
  }
