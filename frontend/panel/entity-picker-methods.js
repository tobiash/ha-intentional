  _friendlyName(entityId) {
    return this._hass?.states?.[entityId]?.attributes?.friendly_name || entityId;
  }

  _entityChoices() {
    const { states = {}, entities = {}, devices = {}, areas = {} } = this._hass || {};
    return Object.entries(states).map(([id, state]) => {
      const attributes = state.attributes || {};
      const entity = entities[id];
      const device = devices[entity?.device_id];
      const areaId = entity?.area_id || device?.area_id || attributes.area_id;
      const area = areas[areaId]?.name || attributes.area_name || attributes.area || areaId;
      const domain = id.split(".")[0];
      const type = attributes.device_class || entity?.device_class || entity?.original_device_class;
      const name = attributes.friendly_name || entity?.name || id;
      const current = this._displayState(id, state.state);
      const unit = ["unknown", "unavailable"].includes(state.state) ? "" : attributes.unit_of_measurement;
      const value = [current, unit].filter(Boolean).join(" ");
      const details = [name === id ? "" : id, area, type?.replaceAll("_", " "), domain, value].filter(Boolean).join(" · ");
      const search = [name, id, area, areaId, domain, type, device?.name_by_user, device?.name, device?.model]
        .join(" ").toLocaleLowerCase();
      return { id, name, nameLower: name.toLocaleLowerCase(), details, search };
    }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  _renderEntityPicker(label, value, focusKey, dataField, placeholder, className = "") {
    const fieldId = `entity-field-${focusKey}`;
    const popupId = `entity-search-${focusKey}`;
    return `<div class="entity-picker ${className}" data-entity-picker>
      <label class="entity-picker-label" for="${fieldId}">${escapeHtml(label)}</label>
      <div class="entity-picker-entry">
        <input id="${fieldId}" ${dataField} data-focus-key="${focusKey}" value="${escapeHtml(value)}"
          placeholder="${placeholder}" autocomplete="off" autocapitalize="off" spellcheck="false">
        <button type="button" class="secondary entity-picker-trigger" data-entity-picker-trigger
          data-focus-key="${focusKey}-search" aria-label="Find entity for ${escapeHtml(label)}"
          aria-controls="${popupId}" aria-expanded="false">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5"></circle><path d="m16 16 4 4"></path>
          </svg>
        </button>
      </div>
      <div id="${popupId}" class="entity-picker-popup" data-entity-picker-popup hidden></div>
    </div>`;
  }

  _openEntityPicker(trigger) {
    this._closeEntityPicker();
    const wrapper = trigger.closest("[data-entity-picker]");
    const popup = wrapper.querySelector("[data-entity-picker-popup]");
    const field = wrapper.querySelector("input");
    const listId = `${popup.id}-options`;
    popup.innerHTML = `<input role="combobox" aria-label="Search entities"
      aria-controls="${listId}" aria-autocomplete="list" aria-expanded="true"
      placeholder="Name, ID, area or type" autocomplete="off" autocapitalize="off" spellcheck="false">
      <div id="${listId}" role="listbox" aria-label="Entities"></div>
      <div class="entity-picker-status" role="status"></div>`;
    const [query, list, status] = popup.children;
    this._entityPicker = { wrapper, trigger, field, popup, query, list, status, choices: this._entityChoices() };
    list.onmousedown = (event) => {
      if (event.target.closest("[data-entity-option]")) event.preventDefault();
    };
    query.oninput = (event) => {
      event.stopPropagation();
      this._filterEntityPicker();
    };
    query.onchange = (event) => event.stopPropagation();
    query.onkeydown = (event) => this._onEntityPickerKey(event);
    popup.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    this._filterEntityPicker();
    this._positionEntityPicker();
    query.focus({ preventScroll: true });
    popup.scrollIntoView({ block: "nearest", inline: "nearest" });
    const viewport = this.ownerDocument.defaultView?.visualViewport;
    if (viewport) {
      const controller = new AbortController();
      this._entityPicker.viewportListener = controller;
      viewport.addEventListener("resize", () => {
        this._positionEntityPicker();
        popup.scrollIntoView({ block: "nearest", inline: "nearest" });
      }, { signal: controller.signal });
    }
  }

  _positionEntityPicker() {
    const { wrapper, popup, list } = this._entityPicker;
    const view = this.ownerDocument.defaultView;
    const viewport = view.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? view.innerHeight);
    const bounds = wrapper.getBoundingClientRect();
    const roomAbove = bounds.top - top - 8;
    const roomBelow = bottom - bounds.bottom - 8;
    const above = roomBelow < popup.offsetHeight && roomAbove > roomBelow;
    popup.classList.toggle("above", above);
    const chromeHeight = popup.offsetHeight - list.offsetHeight;
    list.style.setProperty("--entity-list-height", `${Math.max(76, (above ? roomAbove : roomBelow) - chromeHeight)}px`);
  }

  _filterEntityPicker() {
    const picker = this._entityPicker;
    const query = picker.query.value.toLocaleLowerCase().trim();
    const tokens = query.split(/\s+/).filter(Boolean);
    const matches = picker.choices.filter((choice) => tokens.every((token) => choice.search.includes(token)));
    if (query) {
      const rank = ({ id, nameLower }) => id === query ? 0 : nameLower === query ? 1 : 2;
      matches.sort((a, b) => rank(a) - rank(b));
    }
    picker.matches = matches.slice(0, 24);
    picker.active = -1;
    picker.query.removeAttribute("aria-activedescendant");
    picker.list.innerHTML = picker.matches.map(({ name, details }, index) => `
      <div id="${picker.list.id}-${index}" role="option" aria-selected="false" data-entity-option="${index}">
        <strong>${escapeHtml(name)}</strong>
        <small>${escapeHtml(details)}</small>
      </div>`).join("");
    picker.list.scrollTop = 0;
    picker.status.textContent = matches.length > picker.matches.length
      ? `Showing ${picker.matches.length} of ${matches.length} entities. Refine your search.`
      : matches.length ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}` : "No matching entities";
  }

  _onEntityPickerKey(event) {
    if (event.isComposing) return;
    const picker = this._entityPicker;
    if (!picker) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this._closeEntityPicker(true);
    } else if (event.key === "Enter" && picker.active >= 0) {
      event.preventDefault();
      this._chooseEntity(picker.active);
    } else if (["ArrowDown", "ArrowUp"].includes(event.key) && picker.matches.length) {
      event.preventDefault();
      picker.list.children[picker.active]?.setAttribute("aria-selected", "false");
      picker.active = event.key === "ArrowDown"
        ? Math.min(picker.active + 1, picker.matches.length - 1)
        : picker.active < 0 ? picker.matches.length - 1 : Math.max(picker.active - 1, 0);
      const option = picker.list.children[picker.active];
      option.setAttribute("aria-selected", "true");
      picker.query.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    }
  }

  _chooseEntity(index) {
    const { field, matches } = this._entityPicker;
    const choice = matches[index];
    if (!choice) return;
    this._closeEntityPicker(true);
    if (field.value === choice.id) return;
    field.value = choice.id;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  _closeEntityPicker(restoreFocus = false) {
    const picker = this._entityPicker;
    if (!picker) return;
    this._entityPicker = null;
    picker.viewportListener?.abort();
    picker.trigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) picker.trigger.focus({ preventScroll: true });
    picker.popup.hidden = true;
    picker.popup.replaceChildren();
  }

  _bindEntityPicker(preserveEditor) {
    const picker = this._entityPicker;
    if (picker && (!preserveEditor || !this.shadowRoot.contains(picker.popup))) this._closeEntityPicker();
    if (this._entityPickerBound) return;
    this._entityPickerBound = true;
    this.shadowRoot.addEventListener("click", (event) => {
      const trigger = event.target.closest("[data-entity-picker-trigger]");
      if (trigger) {
        if (trigger === this._entityPicker?.trigger) this._closeEntityPicker();
        else this._openEntityPicker(trigger);
      } else if (this._entityPicker) {
        const option = event.target.closest("[data-entity-option]");
        if (option) this._chooseEntity(Number(option.dataset.entityOption));
        else if (!this._entityPicker.wrapper.contains(event.target)) this._closeEntityPicker();
      }
    });
    this.shadowRoot.addEventListener("focusout", (event) => {
      const current = this._entityPicker;
      if (current?.wrapper.contains(event.target) && !current.wrapper.contains(event.relatedTarget)) this._closeEntityPicker();
    });
  }
