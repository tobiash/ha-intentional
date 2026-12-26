  _renderValidation() {
    if (!this._validation) return `<div class="muted">Validation runs automatically after edits.</div>`;
    if (!this._validation.valid) return `<div role="alert" class="error-box">${(this._validation.errors || []).map(escapeHtml).join("<br>")}</div>`;
    const warnings = this._validation.warnings || [];
    return `
      ${warnings.length ? `<div class="warning-box"><strong>${warnings.length} warning(s)</strong>${warnings.map((warning) => `<p>${escapeHtml(warning.rule_id || "rule")}: ${escapeHtml(warning.message || warning.code)}</p>`).join("")}</div>` : ""}
    `;
  }

  _renderPreview() {
    if (!this._preview) return "";
    const {impact, modifierChanges, ...preview} = this._preview;
    const fieldValue = (value, field, absent) => value === undefined ? absent
      : value === null ? "Unknown" : formatValue(value) + (field === "brightness_pct" ? "%" : "");
    const fields = (list, absent = "No desired value") => `<dl class="detail-values">${list.map(({field, from, to, modifiers = []}) =>
      `<div><dt>${escapeHtml(field === "brightness_pct" ? "Brightness" : field.replaceAll("_", " "))}</dt>
        <dd>${escapeHtml(fieldValue(from, field, absent))} → ${escapeHtml(fieldValue(to, field, absent))}
        ${modifiers.length ? `<small> · Current modifiers: ${escapeHtml(modifiers.map(item => `${item.operation} ${formatValue(item.value)}`).join(", "))}</small>` : ""}</dd></div>`
    ).join("")}</dl>`;
    const targets = impact.targets.map(({target, label, changes}) =>
      `<section><h3>${escapeHtml(this._friendlyName(target))} · ${label}</h3>${fields(changes)}</section>`).join("");
    const history = impact.history.map(({target, changes}) =>
      `<section><h3>${escapeHtml(this._friendlyName(target))} · Lifecycle impact unknown</h3>${fields(changes, "Unknown")}</section>`).join("");
    const effects = impact.effects.map(({effect, horizon}) =>
      `<li>${escapeHtml(`${effect.domain}.${effect.service} · ${effect.rule_id}`)} · ${horizon === 0 ? "Now" : `By ${horizon / 1000} s`}${effect.target ? ` · ${escapeHtml(formatValue(effect.target))}` : ""}</li>`).join("");
    return `<div class="consequences"><h2>Live impact preview</h2>
      ${impact.baselineKnown ? `<p>Current desired → candidate desired</p>
        ${targets}${history}${!targets && !history ? "<p>No resolved desired-state changes in this snapshot.</p>" : ""}`
        : '<p role="status">Current desired state is unavailable. Changes and withdrawals could not be compared.</p>'}
      ${impact.drift.length ? `<details data-key="review-drift"><summary>Existing drift (${impact.drift.length} ${impact.drift.length === 1 ? "target" : "targets"})</summary>
        <p>Actual → unchanged desired</p>${impact.drift.map(({target, changes}) =>
          `<section><h3>${escapeHtml(this._friendlyName(target))}</h3>${fields(changes)}</section>`).join("")}</details>` : ""}
      ${modifierChanges?.length ? `<details data-key="review-modifiers"><summary>Configured modifier changes (${modifierChanges.length})</summary>
        ${modifierChanges.map(({id, target, changes}) =>
          `<section><h3>${escapeHtml(id)} · ${escapeHtml(target)}</h3>${fields(changes, "Not configured")}</section>`).join("")}</details>` : ""}
      ${effects ? `<details data-key="review-effects"><summary>Simulated candidate effects (${impact.effects.length})</summary><ul>${effects}</ul></details>` : ""}
      ${impact.actualUnknown ? '<p class="muted">Some actual values are unavailable for drift comparison.</p>' : ""}
      <p class="muted">${preview.selector_membership === "current_snapshot" ? "Selectors use current membership at every horizon. " : ""}Fresh evaluation starts without live timer history or overrides. Live effect delivery and candidate modifier attribution are unknown.${modifierChanges == null ? " Configured modifiers could not be compared." : ""}</p>
      </div>
      <details data-key="preview"><summary>Technical details</summary><pre>${escapeHtml(JSON.stringify(preview, null, 2))}</pre></details>`;
  }

  _clearScenarioFeedback() {
    if (!this._simulation && !this._simulationError) return;
    this._simulation = null;
    this._simulationError = "";
    this._render();
  }

  _editScenario(button) {
    const { action, step, group, index } = button.dataset;
    const steps = this._scenarioSteps;
    const rows = group ? steps[Number(step)][group] : this._scenarioSelectors;
    if (action === "scenario-add-step") steps.push(newScenarioStep());
    if (action === "scenario-remove-step" && steps.length > 1) steps.splice(Number(index), 1);
    if (action === "scenario-add-row") rows.push({});
    if (action === "scenario-remove-row") rows.splice(Number(index), 1);
    this._simulation = null;
    this._simulationError = "";
    this._render();
    if (action === "scenario-add-step" || action === "scenario-add-row") {
      const key = action === "scenario-add-step" ? `step-${steps.length - 1}-advance`
        : group ? `step-${step}-${group}-${rows.length - 1}-entity` : `selector-${rows.length - 1}-domain`;
      this.shadowRoot.querySelector(`[data-focus-key="${key}"]`)?.focus();
    } else {
      const key = group ? `step-${step}-add-${group}` : "scenario-add-selector";
      const selector = action === "scenario-remove-step"
        ? '[data-action="scenario-add-step"]' : `[data-focus-key="${key}"]`;
      this.shadowRoot.querySelector(selector)?.focus();
    }
  }

  _renderSimulation() {
    const advanced = this._scenarioMode === "advanced";
    return `<section class="scenario">
      <h2>What-if simulation</h2>
      <p class="muted">Use simulation for after/hold timing before installing on the live instance.</p>
      <fieldset ${this._busy ? "disabled" : ""}>
        <legend>Scenario inputs</legend>
        <label class="field"><span>Input mode</span><select data-scenario-mode data-focus-key="scenario-mode">
          <option value="visual" ${advanced ? "" : "selected"}>Visual builder</option>
          <option value="advanced" ${advanced ? "selected" : ""}>Advanced JSON</option>
        </select></label>
        ${advanced ? `
          <label class="field"><span>Simulation timeline array or request object</span><textarea class="small-textarea mono" data-timeline data-focus-key="simulation-timeline">${escapeHtml(this._timelineText)}</textarea></label>
        ` : renderScenarioBuilder(this._scenarioSteps, this._scenarioSelectors)}
      </fieldset>
      <button class="secondary small" data-action="simulate" ${this._busy ? "disabled" : ""}>Run Simulation</button>
      ${this._simulationError ? `<p class="error-box" role="alert">${escapeHtml(this._simulationError)}</p>` : ""}
      <div role="status">${this._simulation ? "Simulation complete." : ""}</div>
      ${this._simulation ? `${renderSimulationSummary(this._simulation)}<details><summary>Raw simulation JSON</summary><pre>${escapeHtml(JSON.stringify(this._simulation, null, 2))}</pre></details>` : ""}
    </section>`;
  }

  _renderHistory() {
    if (this._historyLoading) return `<p role="status">Loading history…</p>`;
    if (!this._historyLoaded) return `<p>History is loaded when this section is opened.</p>`;
    if (!this._history.length) return `<div class="empty">No history yet.</div>`;
    const items = this._history.slice(0, 8).map((item) => `
       <div class="history-item"><div><strong>${escapeHtml(formatTimestamp(item.timestamp || item.created_at))}</strong><span>${escapeHtml(item.reason || "Saved document")} · ${escapeHtml(item.rule_count ?? "?")} Rules · generation ${escapeHtml((item.generation || "").slice(0, 12))}</span></div><button class="secondary small" data-rollback="${escapeHtml(item.generation)}">Review rollback</button></div>
    `).join("");
    return `${items}${this._rollbackReview ? renderRollbackReview(this._rollbackReview) : ""}`;
  }

  _renderMigration() {
    const migration = this._migration;
    const proposal = migration.proposal;
    return `<section class="card migration">
      <div class="card-header"><div><h2>Migrate HA automation</h2><p>Inspect a strict supported subset and add proposed Rules to this editor.</p></div><button class="secondary small" data-action="migration-discover">Discover</button></div>
      <div class="warning-box"><strong>Source automation stays unchanged.</strong><p>Intentional never disables, edits, or calls the source automation. Review overlap before saving.</p></div>
      ${migration.loading ? `<div role="status">${escapeHtml(capitalize(migration.loading))}ing…</div>` : ""}${migration.automations.length ? `<label class="field"><span>Loaded automation</span><select data-migration-select data-focus-key="migration-select" name="migration-select"><option value="">Select…</option>${migration.automations.map((item) => `<option value="${escapeHtml(item.entity_id)}" ${migration.selected === item.entity_id ? "selected" : ""}>${escapeHtml(item.alias || item.entity_id)}</option>`).join("")}</select></label>` : `<div class="muted">Discover loaded automations to begin.</div>`}
      ${migration.inspection ? `<div class="muted">${migration.inspection.supported ? "Supported candidate" : "Unsupported"}. ${(migration.inspection.diagnostics || []).map((item) => escapeHtml(item.message)).join(" ")}</div><button class="secondary small" data-action="migration-propose" ${migration.inspection.supported ? "" : "disabled"}>Propose</button>` : ""}
      ${proposal ? `<pre>${escapeHtml(proposal.yaml || JSON.stringify(proposal.diagnostics, null, 2))}</pre><button data-action="migration-add" ${proposal.supported && proposal.merged_validation?.valid ? "" : "disabled"}>Add to editor</button>` : ""}
    </section>`;
  }

  _renderDraft(preserveEditor) {
    const validation = this._validation;
    return `<section class="draft">
      <div data-editor-region>${preserveEditor ? "" : this._renderEditor()}</div>
      <div data-live-region="validation">${validation && !validation.valid ? this._renderValidation() : ""}</div>
      <details class="inspector" data-live-region="inspector" data-key="inspector">
        <summary>Simulation and history</summary>
        ${this._renderSimulation()}<h2>History</h2>
        ${this._historyError ? `<p role="alert">History unavailable: ${escapeHtml(this._historyError)}</p>` : this._renderHistory()}
      </details>
      <nav class="publish-bar" data-live-region="publish" aria-label="Draft workflow">
        <button data-action="review" ${this._busy || !this._dirty ? "disabled" : ""}>Review changes</button>
      </nav>
    </section>`;
  }
