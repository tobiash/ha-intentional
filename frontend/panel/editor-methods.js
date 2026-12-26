  _newRule() {
    if (this._dirty && !confirm("Discard unsaved editor changes?")) return;
    if (this._editorMode === "document" && this._document) this._contents = this._document.contents;
    const ids = new Set(this._uniqueRules().map(rule => rule.id));
    let nextNumber = ids.size + 1;
    while (ids.has(`new-rule-${nextNumber}`)) nextNumber += 1;
    this._recipeName = "motion";
    this._selectedRuleId = "__new__";
    this._screen = "edit";
    this._selectedRuleForm = EMPTY_RULE();
    this._selectedRuleForm.id = `new-rule-${nextNumber}`;
    this._selectedRuleForm.enabled = false;
    this._selectedRuleForm.reason = "Describe why this rule exists";
    this._selectedRuleContents = stringifyRule(this._selectedRuleForm);
    this._recipeBaseline = this._selectedRuleContents;
    this._editorMode = "visual";
    this._visualModeError = "";
    this._formEdited = true;
    this._dirty = true;
    this._validation = null;
    this._preview = null;
    this._simulation = null;
    this._render();
    this.shadowRoot?.querySelector("[data-recipe-summary]")?.focus();
  }

  _recipeChoices(name, role) {
    const { states = {}, entities = {} } = this._hass || {};
    return this._entityChoices().filter(({ id }) => {
      const { state, attributes = {} } = states[id];
      if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id) || ["unknown", "unavailable"].includes(state)) return false;
      const domain = id.split(".")[0];
      const type = attributes.device_class || entities[id]?.device_class || entities[id]?.original_device_class;
      if (role === "light") {
        const modes = attributes.supported_color_modes;
        return domain === "light" && (name !== "tv" ||
          (Array.isArray(modes) && modes.some(mode => DIMMABLE_COLOR_MODES.has(mode))));
      }
      if (name === "motion") return domain === "binary_sensor" && ["motion", "occupancy"].includes(type);
      if (name === "darkness") return domain === "sensor" && type === "illuminance" &&
        attributes.unit_of_measurement === "lx" && String(state).trim() !== "" && Number.isFinite(Number(state));
      return domain === "media_player" && type === "tv";
    });
  }

  _recipeOptions(role) {
    const choices = this._recipeChoices(this._recipeName, role);
    return [
      ["", choices.length ? "Choose an entity" : "No eligible entities"],
      ...choices.map(({ id, name }) => [id, name === id ? id : `${name} · ${id}`]),
    ];
  }

  _refreshRecipeChoices() {
    if (this._workspace !== "intent" || this._screen !== "edit" || this._selectedRuleId !== "__new__") return;
    const controls = this.shadowRoot.querySelector('[data-editor-disclosure="recipes"][open]');
    if (!controls) return;
    let selectionLost = false;
    for (const select of controls.querySelectorAll("[data-recipe-entity]")) {
      const options = this._recipeOptions(select.dataset.recipeEntity);
      if (options.length === select.options.length && options.every(([value, text], index) =>
        select.options[index].value === value && select.options[index].textContent === text)) continue;
      const selected = select.value;
      select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
      select.value = options.some(([value]) => value === selected) ? selected : "";
      if (selected && !select.value) selectionLost = true;
    }
    if (selectionLost) controls.querySelector("[data-recipe-status]").textContent =
      "An entity is no longer eligible. Choose another entity.";
  }

  _renderRuleRecipes() {
    const name = this._recipeName;
    const recipe = RULE_RECIPES[name];
    const entitySelect = (role, label) =>
      `<div class="field"><label for="recipe-${role}">${label}</label><select id="recipe-${role}" data-recipe-entity="${role}" required>
        <option value="">Choose an entity</option>
      </select></div>`;
    return `<details class="advanced editor-disclosure" data-editor-disclosure="recipes" data-focus-key="rule-recipes">
      <summary data-recipe-summary data-focus-key="recipe-summary">Starter recipes</summary>
      <div class="form-grid">
        <div class="field"><label for="rule-recipe-name">Recipe</label><select id="rule-recipe-name" data-recipe-name data-focus-key="recipe-name">
          ${Object.entries(RULE_RECIPES).map(([id, item]) => `<option value="${id}" ${id === name ? "selected" : ""}>${item.name}</option>`).join("")}
        </select></div>
        ${entitySelect("trigger", recipe.trigger)}
        ${entitySelect("light", name === "tv" ? "Dimmable light" : "Light")}
        ${recipe.amount ? `<label class="field"><span>${recipe.amount}</span><input data-recipe-amount type="number" step="1" min="${recipe.min}" ${recipe.max === null ? "" : `max="${recipe.max}"`} value="${recipe.defaultAmount}" required></label>` : ""}
      </div>
      <button type="button" class="secondary" data-action="use-recipe">Fill rule draft</button>
      <div role="status" data-recipe-status></div>
    </details>`;
  }

  _useRuleRecipe(button) {
    const controls = button.closest("details");
    const inputs = [...controls.querySelectorAll("[required]")];
    if (inputs.some(input => !input.reportValidity())) return;
    const [trigger, light, amount] = inputs.map(input => input.value);
    const name = this._recipeName;
    if (!this._recipeChoices(name, "trigger").some(choice => choice.id === trigger) ||
        !this._recipeChoices(name, "light").some(choice => choice.id === light)) {
      this._refreshRecipeChoices();
      return;
    }
    const current = this._selectedRuleForm;
    if (stringifyRule(current) !== this._recipeBaseline && !confirm("Replace the current rule draft with this recipe?")) return;
    const form = EMPTY_RULE();
    form.id = current.id;
    form.enabled = false;
    form.reason = RULE_RECIPES[name].reason;
    form.conditions = [{ entity: trigger, operator: name === "darkness" ? "lt" : "is", value: name === "darkness" ? String(Number(amount)) : "on" }];
    form.intents[0].target = light;
    if (name === "motion") {
      form.holdMode = "after";
      form.holdAfter = "2m";
    }
    if (name === "tv") form.intents[0].fields = [{ name: "brightness_pct", operator: "max", value: String(Number(amount)) }];
    this._selectedRuleForm = form;
    this._formEdited = true;
    controls.open = false;
    this._markDirty();
    this._render({ replaceEditor: true });
    this.shadowRoot.querySelector('[data-focus-key="field-id"]')?.focus();
  }

  _selectRule(ruleId, { render = true, keepDirty = false, screen = "detail" } = {}) {
    if (!keepDirty && this._dirty && !confirm("Discard unsaved editor changes?")) return;
    clearTimeout(this._validateTimer);
    this._validationRequest += 1;
    this._previewRequest += 1;
    if (this._editorMode === "document" && this._document) this._contents = this._document.contents;
    const block = extractRuleBlock(this._contents, ruleId);
    const apiRule = this._rules.find((rule) => rule.id === ruleId) || null;
    this._selectedRuleId = ruleId;
    this._selectedRuleContents = block;
    this._selectedRuleForm = parseRuleForm(block, apiRule);
    this._screen = screen;
    this._visualModeError = visualModeError(block, apiRule?.definition);
    this._formEdited = false;
    this._editorMode = this._visualModeError ? "yaml" : "visual";
    this._dirty = false;
    this._validation = null;
    this._preview = null;
    this._simulation = null;
    if (render) this._render();
  }

  _showDocument() {
    if (this._dirty && !confirm("Discard unsaved editor changes?")) return;
    this._contents = this._document?.contents ?? this._contents;
    this._editorMode = "document";
    this._screen = "edit";
    this._selectedRuleId = "";
    this._selectedRuleContents = "";
    this._selectedRuleForm = null;
    this._dirty = false;
    this._simulation = null;
    this._simulationError = "";
    this._render();
  }

  _showGuidedDocument() {
    if (this._editorMode !== "partial" || this._busy) return;
    this._screen = "edit";
    if (this._validateLocally().length) {
      void this._validate({ quiet: true });
      return;
    }
    this._contents = this._guidedCandidate();
    this._editorMode = "document";
    this._selectedRuleId = "";
    this._render();
  }

  _showYamlRule() {
    if (this._editorMode === "partial") {
      this._showGuidedDocument();
      return;
    }
    if (this._editorMode === "visual" && this._selectedRuleForm && this._formEdited) {
      this._selectedRuleContents = stringifyRule(this._selectedRuleForm);
    }
    this._editorMode = "yaml";
    this._screen = "edit";
    this._render();
  }

  _showVisualRule() {
    const rules = this._validatedContents === this._candidateContents() ? this._validatedRules : this._rules;
    const rule = rules?.find(rule => rule.id === this._selectedRuleId && rule.block === this._selectedRuleContents);
    const error = visualModeError(this._selectedRuleContents, rule?.definition);
    if (error) {
      this._visualModeError = error;
      this._error = error;
      this._render();
      return;
    }
    if (this._editorMode === "yaml") {
      this._selectedRuleForm = parseRuleForm(this._selectedRuleContents, rule);
    }
    this._visualModeError = "";
    this._editorMode = "visual";
    this._render();
  }

  _availableGuidedFields() {
    if (this._document?.contents !== this._contents) return [];
    return this._document?.guided_fields?.find(rule => rule.id === this._selectedRuleId)?.fields || [];
  }

  _showGuidedFields() {
    if (this._dirty || this._busy || !this._availableGuidedFields().length) return;
    this._guidedValues.clear();
    this._editorMode = "partial";
    this._screen = "edit";
    this._error = "";
    this._render();
  }

  _updateGuidedField(index, value) {
    if (this._editorMode !== "partial" || this._busy) return;
    const field = this._availableGuidedFields()[index];
    if (!field) return;
    if (field.kind === "int" && guidedIntegerIsValid(field, value)) value = String(Number(value));
    if (field.kind === "bool" && !["true", "false"].includes(value)) return;
    if (field.kind.startsWith("state-") && !["on", "off"].includes(value)) return;
    if ((this._guidedValues.get(index) ?? field.value) === value) return;
    if (value === field.value) this._guidedValues.delete(index);
    else this._guidedValues.set(index, value);
    this._markDirty();
    this._dirty = this._guidedValues.size > 0;
    this._render();
  }

  _guidedCandidate() {
    if (!this._guidedValues.size) return this._contents;
    const edits = this._availableGuidedFields().flatMap((field, index) =>
      this._guidedValues.has(index) && guidedIntegerIsValid(field, this._guidedValues.get(index))
        ? [{ ...field, draft: this._guidedValues.get(index) }] : []
    ).sort((a, b) => a.start - b.start);
    const source = Array.from(this._contents);
    const parts = [];
    let cursor = 0;
    for (const { start, end, kind, draft } of edits) {
      parts.push(source.slice(cursor, start).join(""));
      if (kind === "int") parts.push(String(Number(draft)));
      else if (kind === "bool") parts.push(draft);
      else if (kind === "state-bool") parts.push(draft === "on" ? "true" : "false");
      else parts.push(JSON.stringify(draft).replace(/[\u007f-\u009f\u2028\u2029\ufffe\uffff]/g,
        char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0")));
      cursor = end;
    }
    parts.push(source.slice(cursor).join(""));
    return parts.join("");
  }

  _candidateContents() {
    if (this._editorMode === "partial") return this._guidedCandidate();
    if (this._editorMode === "document") return this._contents;
    if (!this._selectedRuleId) return this._contents;
    const ruleContents = this._editorMode === "visual" && this._formEdited ? stringifyRule(this._selectedRuleForm) : this._selectedRuleContents;
    if (this._selectedRuleId === "__new__") return appendRuleBlock(this._contents, ruleContents);
    return replaceRuleBlock(this._contents, this._selectedRuleId, ruleContents);
  }

  _validateLocally() {
    if (this._editorMode === "partial") {
      return this._availableGuidedFields().flatMap((field, index) =>
        guidedIntegerIsValid(field, this._guidedValues.get(index) ?? field.value)
          ? [] : [`${field.label} must be a whole number from 0 to ${field.maximum}.`]
      );
    }
    if (this._editorMode !== "visual" || !this._selectedRuleForm) return [];
    const errors = [];
    const form = this._selectedRuleForm;
    if (!form.id.trim()) errors.push("Rule ID is required.");
    if (!/^[a-zA-Z0-9_.:-]+$/.test(form.id.trim())) errors.push("Rule ID may only contain letters, numbers, dot, underscore, colon, and dash.");
    if (this._selectedRuleId === "__new__" && this._uniqueRules().some((rule) => rule.id === form.id.trim())) errors.push("Rule ID already exists.");
    if (!form.conditions.some((condition) => condition.entity.trim())) errors.push("Add at least one When condition.");
    const alerts = [form.alert, ...(form.alerts || [])].filter(Boolean);
    if (!form.intents.some((intent) => intent.target.trim()) && !form.effects.some((effect) => effect.service.trim()) && !alerts.length) errors.push("Add at least one target intent, Alert, or effect.");
    if (alerts.length > 16) errors.push("A Rule may define at most 16 Alerts.");
    if (new Set(alerts.map((alert) => alert.name.trim())).size !== alerts.length) errors.push("Alert names must be unique within a Rule.");
    for (const alert of alerts) {
      if (!alert.name.trim()) errors.push("Alert name is required.");
      if (!alert.summary.trim()) errors.push("Alert summary is required.");
      if (alert.mode === "pulse" && !alert.resolveAfter.trim()) errors.push("Pulse Alerts require Resolve after.");
      if (alert.mode === "state" && alert.resolveAfter.trim()) errors.push("State Alerts cannot use Resolve after.");
      if (parseAlertLabels(alert.labels) === null) errors.push("Alert labels must be comma-separated key=value pairs.");
      if (alert.escalations.length > 3) errors.push("An Alert may define at most three escalations.");
      for (const step of alert.escalations) if (!step.after.trim()) errors.push("Each Alert escalation requires an After duration.");
    }
    for (const intent of form.intents.filter((item) => item.target.trim())) {
      if (!intent.fields.some((field) => field.name.trim())) errors.push(`Target ${intent.target} has no desired state fields.`);
    }
    for (const effect of form.effects.filter((item) => item.service.trim())) {
      if (!/^\w+\.\w+$/.test(effect.service.trim())) errors.push(`Effect service ${effect.service} must look like domain.service.`);
      for (const key of ["target", "data"]) {
        const value = effect[key].trim();
        if (value) {
          try {
            const parsed = JSON.parse(value);
            if (containsNonFiniteNumber(parsed)) throw new Error("non-finite numbers are not supported");
          } catch (err) { errors.push(`Effect ${key} JSON is invalid: ${err.message || err}`); }
        }
      }
    }
    return errors;
  }

  _uniqueRules() {
    // The published document changes only on load or save. Never cache live state or an editable draft here.
    if (this._ruleCache?.source === this._rules) return this._ruleCache.unique;
    const rules = new Map();
    for (const rule of this._rules) {
      const existing = rules.get(rule.id);
      if (existing) existing.count += 1;
      else rules.set(rule.id, { ...rule, count: 1 });
    }
    this._ruleCache = { source: this._rules, unique: [...rules.values()] };
    return this._ruleCache.unique;
  }

  _ruleSummaries(contents, normalized = []) {
    const authored = contents === this._document?.contents ? this._document.authored_rules : contents === this._validatedContents ? this._validatedAuthoring : [];
    return parseDocumentRuleSummaries(contents, [...(authored || []), ...normalized]);
  }
