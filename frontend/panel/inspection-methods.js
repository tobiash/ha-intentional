  _activityAllowed() {
    return this._workspace === "intent" && this._screen === "devices"
      && this._hass?.user?.is_admin === true;
  }

  _openActivity(target) {
    if (!this._activityAllowed()) return;
    this._activity = { target, hours: "24", entryTarget: target };
    void this._loadActivity(target, "24");
  }

  async _loadActivity(target, hours) {
    if (!this._activityAllowed() || !this._activity) return;
    const previous = this._activity;
    const snapshot = previous.appliedTarget === target && previous.appliedHours === hours
      ? previous.snapshot : null;
    const activity = {
      ...previous, target, hours, appliedTarget: target, appliedHours: hours,
      snapshot, loading: true, error: "",
    };
    this._activity = activity;
    this._render();
    const params = new URLSearchParams({ limit: String(ACTIVITY_LIMIT) });
    if (target) params.set("target", target);
    if (hours) params.set("since_ms", String(Date.now() - Number(hours) * 3600000));
    const current = () => this._activity === activity && this._activityAllowed() && !this._detached;
    try {
      const result = await this._api("GET", `decision_log?${params}`);
      if (!current()) return;
      if (!Array.isArray(result?.events) || !Number.isInteger(result.capacity)
          || typeof result.persistent !== "boolean") throw new Error("Invalid decision log response");
      activity.snapshot = {
        events: result.events,
        capacity: result.capacity,
        persistent: result.persistent,
        loadedAt: Date.now(),
      };
    } catch (error) {
      if (!current()) return;
      if ([401, 403].includes(Number(error.status))) {
        activity.snapshot = null;
        activity.error = "Activity requires Home Assistant administrator access.";
      } else {
        activity.error = error.status === 503 ? "Activity is unavailable while Intentional is unloaded."
          : "Could not load activity. Check the entity ID or try again.";
      }
    } finally {
      if (current()) {
        activity.loading = false;
        this._render();
      }
    }
  }

  _renderActivity() {
    const { target, hours, appliedTarget, appliedHours, snapshot, loading, error } = this._activity;
    return `<section class="overview device-explorer activity">
      <button class="secondary" data-action="close-activity">Back to devices</button>
      <h1 id="device-activity-title" tabindex="-1">Device activity</h1>
      <form class="activity-filters">
        <label>Target entity ID
          <input name="target" placeholder="All devices" maxlength="255"
            pattern="[a-z0-9_]+[.][a-z0-9_]+" value="${escapeHtml(target)}">
        </label>
        <label>Time range <select name="hours">${[...ACTIVITY_RANGES].map(([value, label]) =>
          `<option value="${value}" ${hours === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <button class="secondary" type="submit">Update activity</button>
      </form>
      <p role="status">${loading ? "Loading activity…" : snapshot ?
        `${snapshot.events.length} recorded events · Loaded ${escapeHtml(formatMsTimestamp(snapshot.loadedAt))}` : ""}</p>
      ${error ? `<p role="alert">${error}${snapshot ? " Showing the previous results." : ""}</p>` : ""}
      ${snapshot ? `<p class="muted">Results for ${escapeHtml(appliedTarget || "all devices")} ·
        ${ACTIVITY_RANGES.get(appliedHours)}</p>
        <p class="muted">Keeps up to ${snapshot.capacity} events across all targets.
        ${snapshot.persistent ? "Local persistence is enabled." : "History resets when Intentional unloads."}</p>
        ${snapshot.events.length >= ACTIVITY_LIMIT ? `<p>Showing the newest ${ACTIVITY_LIMIT} matches. Older matches may be omitted. Narrow the time range or target.</p>` : ""}
        ${snapshot.events.length ? `<ol class="activity-events">${snapshot.events.map(renderActivityEvent).join("")}</ol>`
          : "<p>No recorded activity matches these filters.</p>"}` : ""}
    </section>`;
  }

  async _inspectRules() {
    const document = this._document;
    const request = {};
    this._inspectionRequest = request;
    this._inspection = null;
    this._inspectionError = "";
    this._render();
    try {
      const result = await this._api("POST", "validate", { contents: document.contents, inspection: true });
      if (this._inspectionRequest !== request || document !== this._document) return;
      if (!Array.isArray(result.inspection)) throw new Error("Inspection data unavailable.");
      this._inspection = result;
    } catch (error) {
      if (this._inspectionRequest !== request || document !== this._document) return;
      this._inspectionError = error.body?.errors?.map(item => item.message || item).join(" ") || error.message;
    }
    if (!this._detached && this._screen === "inspection") this._render();
  }

  async _scanRepair() {
    if (this._screen !== "inspection" || !this._inspection || !this._document) return;
    const run = { document: this._document, inspection: this._inspection, choices: new Map(), loading: true };
    this._repair = run;
    this._render();
    try {
      const result = await this._api("POST", "validate", {
        contents: run.document.contents, repair_advisor: true,
      });
      run.spans = result.valid === true ? result.repair_spans : null;
    } catch {
      run.spans = null;
    } finally {
      run.loading = false;
      if (this._activeRepair() === run) this._render();
    }
  }

  _activeRepair() {
    const run = this._repair;
    return run && !this._detached && this._workspace === "intent" && this._screen === "inspection"
      && run.document === this._document && run.inspection === this._inspection ? run : null;
  }

  async _repairEvidence(target) {
    const run = this._activeRepair();
    if (!run || this._hass?.user?.is_admin !== true
        || !repairDependencies(run.inspection).get(target)?.output) return;
    const evidence = { loading: true };
    run.evidence = evidence;
    this._render();
    const until = Date.now();
    const since = until - 3600000;
    const params = new URLSearchParams({ target, limit: "50", since_ms: since, until_ms: until });
    try {
      const result = await this._api("GET", `decision_log?${params}`);
      if (this._activeRepair() !== run || run.evidence !== evidence
          || this._hass?.user?.is_admin !== true) return;
      evidence.summary = summarizeRepairEvidence(result.events, target, since, until);
      evidence.target = target;
    } catch {
      evidence.error = true;
    } finally {
      evidence.loading = false;
      if (this._activeRepair() === run) this._render();
    }
  }

  _renderRepair() {
    if (!this._inspection) return "";
    const run = this._activeRepair();
    const dependencies = run ? repairDependencies(run.inspection) : new Map();
    const findings = [...dependencies].filter(([id]) => repairState(this._hass, id));
    const dynamicTargets = run?.inspection.inspection.some(rule => rule.dynamic_targets);
    const outputs = [...dependencies].filter(([, ref]) => ref.output);
    const stale = run && this._world?.rule_generation && this._world.rule_generation !== run.document.generation;
    const evidence = this._hass?.user?.is_admin === true ? run?.evidence : null;
    return `<section aria-labelledby="repair-heading">
      <h3 id="repair-heading">Repair advisor</h3>
      <button class="secondary" data-action="repair-scan" aria-disabled="${Boolean(run?.loading)}">Check references</button>
      ${run?.loading ? '<p role="status">Checking published references…</p>' : run ? `
        <p role="status">${findings.length ? `${findings.length} references need attention.` :
          this._hass?.states ? "No unavailable or invisible authored references found." : "HA state snapshot unavailable."}</p>
        ${findings.map(([id, ref]) => {
          const spans = Object.hasOwn(run.spans || {}, id) ? run.spans[id] : [];
          const options = repairCandidates(this._hass, id, spans, dependencies, dynamicTargets);
          const key = `repair-replacement-${id}`;
          return `<div>
            <strong>${escapeHtml(id)}</strong> · ${repairState(this._hass, id)}
            <p>${escapeHtml([...ref.rules].join(", "))}</p>
            ${this._dirty ? '<p>Finish your unsaved draft before creating a repair draft.</p>' :
              stale ? "<p>Reload the published rules before creating a repair draft.</p>" :
              options.length ? `<p>Affected intent keys · ${spans.map(
                span => escapeHtml(`${span.rule} (${span.fields.join(", ")})`)).join(", ")}</p>
                <label for="${key}">Replacement for ${escapeHtml(id)}</label>
                <select id="${key}" data-repair-choice="${escapeHtml(id)}"><option value="">Choose an entity</option>
                  ${options.map(option => `<option value="${escapeHtml(option)}" ${run.choices.get(id) === option ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}
                </select>
                <button class="secondary" data-action="repair-draft" data-target="${escapeHtml(id)}" data-select="${key}">Create repair draft</button>` :
                `<p>${!run.spans ? "Repair data unavailable." : spans.length && dynamicTargets
                  ? "Target selectors may already control the replacement. Edit the YAML manually."
                  : spans.length ? "No available replacement matches the required capabilities."
                  : "This reference needs a manual YAML edit."}</p>`}
          </div>`;
        }).join("")}
        ${findings.length ? `<button class="secondary" data-action="repair-editor">${this._dirty ? "Continue editing" : "Open YAML editor"}</button>` : ""}
        <p role="status">${escapeHtml(run.message || "")}</p>
        ${this._hass?.user?.is_admin === true && outputs.length ? `
          <label for="repair-history-target">Recent evidence for target</label>
          <select id="repair-history-target">
            ${outputs.map(([id]) => `<option value="${escapeHtml(id)}" ${id === run.historyTarget ? "selected" : ""}>${escapeHtml(id)}</option>`).join("")}
          </select>
          <button class="secondary" data-action="repair-evidence">Check last hour</button>
          <p role="status">${evidence?.loading ? "Checking recent evidence…" : evidence?.error ? "Decision history unavailable." :
            evidence?.summary ? `${escapeHtml(evidence.target)} · ${escapeHtml(evidence.summary)}` : ""}</p>` : ""}
      ` : ""}
    </section>`;
  }

  _openRepairEditor(candidate) {
    if (this._dirty) {
      this._screen = "edit";
      this._render();
      this.shadowRoot.querySelector(".yaml-editor, [data-field]")?.focus();
      return;
    }
    this._showDocument();
    this._contents = candidate ?? this._contents;
    if (candidate !== undefined) this._markDirty();
    this._render({ replaceEditor: true });
    this.shadowRoot.querySelector(".yaml-editor")?.focus();
  }

  _draftRepair(target, replacement) {
    const run = this._activeRepair();
    if (!run || this._dirty || this._busy ||
        (this._world?.rule_generation && this._world.rule_generation !== run.document.generation)) return;
    const spans = Object.hasOwn(run.spans || {}, target) ? run.spans[target] : [];
    const dynamicTargets = run.inspection.inspection.some(rule => rule.dynamic_targets);
    if (!repairState(this._hass, target) ||
        !repairCandidates(this._hass, target, spans, repairDependencies(run.inspection), dynamicTargets).includes(replacement)) {
      run.message = "Choose a currently available, compatible replacement.";
      this._render();
      return;
    }
    const source = Array.from(run.document.contents);
    let nextStart = source.length;
    for (const { start, end } of [...spans].sort((a, b) => b.start - a.start)) {
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start
          || end > nextStart || ![target, `'${target}'`, `"${target}"`].includes(source.slice(start, end).join(""))) {
        run.message = "Repair references could not be verified. Open the YAML editor to make changes.";
        this._render();
        return;
      }
      nextStart = start;
      source.splice(start, end - start, replacement);
    }
    this._openRepairEditor(source.join(""));
  }

  _renderInspection() {
    const result = this._inspection;
    const worldGeneration = this._world?.rule_generation;
    const generationMatches = Boolean(worldGeneration && worldGeneration === this._document?.generation);
    const liveWorld = generationMatches && !this._worldError ? this._world : null;
    const rows = result ? inspectionRows(result, liveWorld, this._hass?.states) : [];
    const query = this._inspectionSearch.trim().toLowerCase();
    const matches = rows.filter(row => (
      (this._inspectionFilter === "all" || row.type === this._inspectionFilter)
      && row.text.toLowerCase().includes(query)
    ));
    const options = [["all", "All"], ["dependencies", "Dependencies"], ["observed", "Observed"],
      ["possible", "Possible"], ["definite", "Definite"], ["modifiers", "Modifiers"],
      ["references", "References"], ["advisory", "Other warnings"]];

    return `<section class="overview rule-inspection">
      <button class="secondary" data-action="inspection-back">All rules</button>
      <h2 id="rule-inspection-title" tabindex="-1">Rule inspection</h2>
      ${this._renderRepair()}
      <div class="actions">
        <label for="inspection-search">Search rules or entities</label>
        <input type="search" id="inspection-search" value="${escapeHtml(this._inspectionSearch)}">
        <label for="inspection-filter">Show</label>
        <select id="inspection-filter">${options.map(([value, name]) =>
          `<option value="${value}" ${this._inspectionFilter === value ? "selected" : ""}>${name}</option>`).join("")}</select>
      </div>
      ${liveWorld ? "" : worldGeneration && !generationMatches
        ? '<p role="status">Rule document and live snapshot differ. Reload the panel to update inspection.</p>'
        : '<p role="status">Live evidence unavailable or stale.</p>'}
      ${this._inspectionError ? `<p role="alert">${escapeHtml(this._inspectionError)}</p><button class="secondary" data-action="inspection-retry">Retry inspection</button>` :
        result ? `<p role="status">${matches.length} matching entries</p>
          ${matches.length ? `<ul>${matches.map(row =>
            `<li><strong>${escapeHtml(row.label)}</strong> · ${escapeHtml(row.text)}</li>`).join("")}</ul>` : ""}` :
        '<p role="status">Checking published rules…</p>'}
    </section>`;
  }
