  _ledgerRules() {
    const rules = this._uniqueRules();
    this._ruleCache.prepared ??= rules.map(prepareLedgerRule);
    return buildRuleViewModels(this._ruleCache.prepared, this._world || {}, this._hass?.states || {});
  }

  _renderRules(allRules = this._ledgerRules()) {
    const query = this._ruleSearch.trim().toLocaleLowerCase();
    const phase = this._rulePhaseFilter;
    const group = this._ruleGroupFilter;
    const headings = this._ruleHeadings(allRules);
    const rules = allRules.filter(rule => (phase === "all" || rule.section === phase) && (group === "all" || rule.group === group) && [rule.id, headings.get(rule.id), rule.title, rule.group, rule.profile, ...(rule.definition?.labels || []), ...rule.targets.flatMap(target => [target.id, target.title])].join(" ").toLocaleLowerCase().includes(query));
    if (!allRules.length && this._loadError) return `<div class="empty">Rules could not be read. Use Reload to try again.</div>`;
    if (!allRules.length && (this._loading || !this._document)) return `<div class="empty">Reading rules…</div>`;
    if (!allRules.length) return `<div class="empty">No rules yet.</div>`;
    const groups = [...new Set(allRules.map(rule => rule.group).filter(Boolean))].sort();
    const narrowed = phase !== "all" || group !== "all";
    const filtered = Boolean(query) || narrowed;
    const filters = `<div class="rule-filters"><label>Find a rule<input type="search" data-rule-search data-focus-key="rule-search" placeholder="Name, room or target" value="${escapeHtml(this._ruleSearch)}"></label><details class="rule-filter-details" data-key="filters" data-expanded="${narrowed}"${narrowed ? " open" : ""}><summary>Filters</summary><label>Status<select data-rule-phase data-focus-key="rule-phase">${[["all", "All statuses"], ["attention", "Needs attention"], ["active", "Active now"], ["waiting", "Waiting"], ["disabled", "Disabled / paused"]].map(([value, label]) => `<option value="${value}" ${phase === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>${groups.length ? `<label>Group<select data-rule-group data-focus-key="rule-group"><option value="all">All groups</option>${groups.map(name => `<option value="${escapeHtml(name)}" ${group === name ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}</select></label>` : ""}</details></div>`;
    if (!rules.length) return `${filters}<div class="empty">No matching rules.</div><button class="secondary" data-action="clear-filters">Clear filters</button>`;
    const hasAttention = allRules.some(rule => rule.section === "attention");
    return filters + [["attention", "Needs attention"], ["active", "Active now"], ["waiting", "Waiting"], ["disabled", "Disabled / Paused"]].map(([key, label]) => {
      const matches = rules.filter(rule => rule.section === key);
      if (!matches.length) return "";
      const rows = matches.map(rule => this._renderRuleRow(rule, headings.get(rule.id))).join("");
      if (key === "attention") return `<section class="ledger-section" data-key="${key}" role="group" aria-label="${label}">${rows}</section>`;
      const open = filtered || (key === "active" && !hasAttention);
      return `<details class="ledger-section" data-key="${key}" data-expanded="${filtered ? "search" : open}"${open ? " open" : ""}><summary>${label}<span>${matches.length}</span></summary>${rows}</details>`;
    }).join("");
  }

  _renderRuleRow(rule, heading) {
    const selected = this._selectedRuleId === rule.id;
    return `<button class="rule${selected ? " selected" : ""}" data-rule-id="${escapeHtml(rule.id)}"${selected ? ' aria-current="true"' : ""} title="${escapeHtml(rule.title)}">
      <span class="rule-title">${escapeHtml(heading)}</span>
      <span class="rule-reason">${escapeHtml(this._ruleSummary(rule))}</span>
    </button>`;
  }

  _ruleHeadings(allRules) {
    const owners = new Map();
    for (const rule of allRules) {
      for (const { id } of rule.targets) owners.set(id, (owners.get(id) || 0) + 1);
    }
    const headings = new Map(), seen = new Set(), duplicates = new Set();
    for (const rule of allRules) {
      const [target] = rule.targets;
      const single = rule.targets.length === 1 && owners.get(target.id) === 1 && target.title !== target.id;
      const heading = single ? target.title : this._shortRuleTitle(rule.id, rule.title);
      headings.set(rule.id, heading);
      if (seen.has(heading)) duplicates.add(heading);
      seen.add(heading);
    }
    for (const [id, heading] of headings) {
      if (duplicates.has(heading)) headings.set(id, `${heading} (${id})`);
    }
    return headings;
  }

  _shortRuleTitle(id, title) {
    if (title && title !== id && title.length <= 38) return title;
    const label = this._humanizeRuleId(id);
    return title && title.length < label.length && title !== id ? title : label;
  }

  _humanizeRuleId(id) {
    const words = String(id).replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[._:\s-]+/).filter(Boolean);
    if (!words.length) return String(id);
    return [words[0][0].toUpperCase() + words[0].slice(1), ...words.slice(1)].join(" ");
  }

  _renderOverview() {
    const rules = this._ledgerRules();
    const attention = rules.filter((rule) => rule.section === "attention").length;
    const targets = (this._world?.targets || []).filter(target => target.desired != null);
    const unconfirmed = targets.filter(target => target.plan_match !== "match" || ["unknown", "unavailable"].includes(target.actual?.state)).length;
    const degraded = this._world?.health?.status === "degraded";
    const title = this._loadError ? "Could not load your rules" : this._worldError ? "Live status unavailable" : !this._world || this._documentLoading ? "Loading intentions…" : degraded ? "Intentional needs attention" : attention ? `${attention} rule${attention === 1 ? " needs" : "s need"} attention` : unconfirmed ? "Some devices are unconfirmed" : !rules.length ? "No rules configured" : !targets.length ? "No devices under rule control" : "Devices match their rules";
    const detail = this._loadError ? "Use Reload to try again." : this._worldError && this._world ? "Showing the last available snapshot." : degraded ? "Review the affected rules and Home Assistant integration diagnostics." : "";
    return `<section class="overview">
      <div class="ledger-head ${this._worldError || attention || unconfirmed || degraded ? "needs-attention" : !this._world ? "loading" : ""}" role="status"><h2>${escapeHtml(title)}</h2>${detail ? `<p>${escapeHtml(detail)}</p>` : ""}${this._worldError ? `<p>${escapeHtml(this._worldError)}</p><button class="secondary" data-action="refresh-world">Retry live status</button>` : ""}${this._worldUpdatedAt && this._world && this._worldError ? `<small>Last checked ${escapeHtml(new Date(this._worldUpdatedAt).toLocaleTimeString())}</small>` : ""}</div>
      ${!this._world && !this._worldError ? `<div class="loading-placeholder" aria-hidden="true">Loading live status…</div>` : ""}
      <div class="actions device-entry"><button data-action="new-rule" ${!this._document || this._documentLoading || this._loadError ? "disabled" : ""}>Create rule</button><button class="secondary" data-action="show-devices" ${this._documentLoading ? "disabled" : ""}>Browse devices</button> <button class="secondary" data-action="inspect-rules" ${!this._document || this._documentLoading ? "disabled" : ""}>Inspect rules</button></div>
      <div class="ledger">${this._renderRules(rules)}</div>
      <details class="create" data-key="create"><summary>Import and migration</summary><div class="actions"><button class="secondary" data-action="show-document">Import or edit document YAML</button><button class="secondary" data-action="migration-discover">Migrate HA automation</button></div>${this._renderMigration()}</details>
    </section>`;
  }
