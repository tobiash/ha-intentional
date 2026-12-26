  _renderReview() {
    const candidate = this._candidateContents();
    const ready = this._dirty && this._stage === "Reviewed" && this._reviewedFingerprint === candidateFingerprint(candidate);
    return `<section class="review card">
      <button class="secondary back" data-action="resume-edit" ${this._busy ? "disabled" : ""}>Back to editing</button>
      <h1>Review changes</h1>
      ${this._validation?.valid && !this._validation.warnings?.length ? "" : this._renderValidation()}
      ${this._renderPreview()}
      <details data-key="changes"><summary>Compare YAML</summary>
        ${renderSourceChanges(this._document?.contents || "", candidate)}
      </details>
      <div class="detail-actions"><button data-action="save" ${this._busy || !ready || !this._preview || this._preview.errors?.length ? "disabled" : ""}>Apply changes</button></div>
    </section>`;
  }

  _renderWorkspace(preserveEditor) {
    if (this._workspace === "alert") return this._renderAlertWorkspace();
    if (this._workspace === "policy") return this._renderPolicyWorkspace();
    if (this._screen === "overview") return this._renderOverview();
    if (this._screen === "inspection") return this._renderInspection();
    if (this._screen === "devices") return this._renderDevices();
    if (this._screen === "detail") return this._renderRuleDetail();
    if (this._screen === "review") return this._renderReview();
    return this._renderDraft(preserveEditor);
  }

  _render({ replaceEditor = false } = {}) {
    if (!this.shadowRoot) return;
    if (this._identityLocked) {
      const title = this._screen === "devices" ? "Devices" : "Intentional";
      this.shadowRoot.innerHTML = `<h1>${title}</h1><p role="status">Reopen Intentional after changing accounts.</p>`;
      return;
    }
    if (!this._activityAllowed()) this._activity = null;
    const viewKey = [Boolean(this._activity), this._workspace, this._screen, this._editorMode, this._selectedRuleId, this._selectedAlertId].join("|");
    const sameView = viewKey === this._renderedViewKey;
    const preserveEditor = sameView && !replaceEditor && this._workspace === "intent" && this._screen === "edit" && Boolean(this.shadowRoot.querySelector("[data-editor-region]"));
    const version = this._health?.version ? `v${this._health.version}` : "";
    const generation = this._document?.generation ? this._document.generation.slice(0, 12) : "not loaded";
    const html = `
      <style>${styles}</style>
         <main class="${this._narrow ? "narrow" : ""}" aria-busy="${this._busy || this._alertsBusy || this._policyBusy}">
         <div data-live-region="header">
          ${this._workspace === "intent" && this._screen !== "overview" ? "" : `
            <header><h1>Intentional</h1><button class="secondary" data-action="reload" ${this._busy ? "disabled" : ""}>Reload</button></header>
            <nav class="workspace-tabs" aria-label="Intentional workspaces">
              ${[["intent", "Rules"], ["alert", "Alerts"], ["policy", "Alert policy"]].map(([key, label]) => `<button data-action="switch-workspace" data-workspace="${key}" ${this._workspace === key ? 'class="selected" aria-current="page"' : ""}>${label}</button>`).join("")}
            </nav>`}
          <div class="sr-status" aria-live="polite">${escapeHtml(this._workspace === "policy" ? this._policyStage : this._stage)}${this._busy || this._alertsBusy || this._policyBusy ? ", loading" : ""}</div>${this._workspace === "intent" && this._error ? `<div class="banner" role="alert">${escapeHtml(this._error)}</div>` : ""}
          ${this._workspace === "intent" && this._dirty && ["overview", "detail", "devices", "inspection"].includes(this._screen) ? `<div class="draft-notice">Unsaved changes <button class="secondary" data-action="continue-draft">Continue editing</button></div>` : ""}
          </div>
          ${this._renderWorkspace(preserveEditor)}
          ${this._workspace === "intent" && this._screen === "overview" ? `<details class="about" data-key="about"><summary>Panel information</summary><p>${escapeHtml(version)} · generation ${escapeHtml(generation)}</p></details>` : ""}
       </main>
    `;
    // A background world refresh often changes only counters that are not on this screen.
    const readOnly = this._workspace === "intent" && ["overview", "detail", "devices", "inspection"].includes(this._screen);
    if (readOnly && sameView && this._lastReadOnlyHtml === html) return;
    this._lastReadOnlyHtml = readOnly ? html : null;
    const viewState = sameView ? captureViewState(this.shadowRoot) : null;
    if (preserveEditor) {
      const template = this.ownerDocument.createElement("template");
      template.innerHTML = html;
      for (const region of ["header", "validation", "inspector", "publish"]) {
        const selector = `[data-live-region="${region}"]`;
        reconcileDom(this.shadowRoot.querySelector(selector), template.content.querySelector(selector));
      }
      this.shadowRoot.querySelector("main").setAttribute("aria-busy", String(this._busy));
      this.shadowRoot.querySelector("main").classList.toggle("narrow", Boolean(this._narrow));
    } else if (sameView) {
      const template = this.ownerDocument.createElement("template");
      template.innerHTML = html;
      reconcileDom(this.shadowRoot, template.content);
    } else {
      this.shadowRoot.innerHTML = html;
    }
    const navigate = !sameView && this._renderedViewKey && this._workspace === "intent";
    this._renderedViewKey = viewKey;
    this._bindEvents(preserveEditor);
    restoreViewState(this.shadowRoot, viewState);
    if (replaceEditor) this._refreshRecipeChoices();
    if (navigate) {
      const title = this.shadowRoot.querySelector("h1, h2");
      if (title) {
        title.tabIndex = -1;
        title.focus({ preventScroll: true });
        this.shadowRoot.querySelector("main").scrollIntoView({ block: "start" });
      }
    }
  }
