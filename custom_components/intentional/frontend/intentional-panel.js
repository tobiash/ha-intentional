const API_BASE = "intentional";

const EMPTY_RULE = () => ({
  id: "",
  enabled: true,
  reason: "",
  labels: "",
  group: "",
  profile: "",
  notes: "",
  authority: "automation",
  confidence: "1.0",
  conditionMode: "all",
  conditions: [{ entity: "", operator: "is", value: "on" }],
  after: "",
  holdMode: "none",
  holdAfter: "",
  holdEntity: "",
  holdOperator: "is",
  holdValue: "off",
  holdFor: "",
  intents: [{ target: "", fields: [{ name: "state", operator: "value", value: "on" }], transitionAssert: "", transitionChange: "", transitionWithdraw: "", ttl: "", manualOverrideTtl: "", linger: "", easing: "linear" }],
  effects: [],
  alert: null,
  alerts: [],
});

const RULE_RECIPES = {
  motion: { name: "Motion lighting", trigger: "Motion or occupancy sensor", reason: "Light the room while occupied" },
  darkness: { name: "Darkness threshold", trigger: "Illuminance sensor", reason: "Light the room below the illuminance threshold", amount: "Threshold (lx)", defaultAmount: 50, min: 1, max: null },
  tv: { name: "TV brightness cap", trigger: "TV", reason: "Limit light brightness while the TV is on", amount: "Maximum brightness (%)", defaultAmount: 40, min: 1, max: 100 },
};
const DIMMABLE_COLOR_MODES = new Set(["brightness", "color_temp", "hs", "xy", "rgb", "rgbw", "rgbww", "white"]);

class IntentionalPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._document = null;
    this._health = null;
    this._history = [];
    this._world = null;
    this._worldError = "";
    this._worldPromise = null;
    this._worldUpdatedAt = null;
    this._loadRequest = 0;
    this._loading = false;
    this._documentLoading = false;
    this._loadError = "";
    this._historyError = "";
    this._historyRequest = 0;
    this._historyLoaded = false;
    this._historyLoading = false;
    this._workspace = "intent";
    this._screen = "overview";
    this._deviceSearch = "";
    this._deviceReturn = null;
    this._rules = [];
    this._ruleSearch = "";
    this._rulePhaseFilter = "all";
    this._ruleGroupFilter = "all";
    this._selectedRuleId = "";
    this._selectedRuleContents = "";
    this._selectedRuleForm = null;
    this._openTargetIntents = new WeakSet();
    this._targetGroupCohorts = new WeakMap();
    this._editorMode = "visual";
    this._contents = "";
    this._dirty = false;
    this._busy = false;
    this._error = "";
    this._localErrors = [];
    this._validation = null;
    this._preview = null;
    this._stage = "Draft";
    this._reviewedFingerprint = "";
    this._rollbackReview = null;
    this._worldRefreshTimer = null;
    this._simulation = null;
    this._timelineText = "[{\"states\":{}}]";
    this._scenarioMode = "visual";
    this._scenarioSteps = [newScenarioStep()];
    this._scenarioSelectors = [];
    this._simulationError = "";
    this._validateTimer = null;
    this._validationRequest = 0;
    this._previewRequest = 0;
    this._formEdited = false;
    this._visualModeError = "";
    this._guidedValues = new Map();
    this._migration = { automations: [], selected: "", inspection: null, proposal: null, loading: "" };
    this._alerts = [];
    this._resolvedAlertsVisible = 0;
    this._resolvedAlerts = [];
    this._resolvedAlertTotal = 0;
    this._resolvedCursor = null;
    this._resolvedBusy = false;
    this._resolvedError = "";
    this._alertsError = "";
    this._alertsBusy = false;
    this._selectedAlertId = "";
    this._alertDetail = null;
    this._alertDetailError = "";
    this._alertComment = "";
    this._silenceReason = "";
    this._policyDocument = null;
    this._policyContents = "";
    this._policyStage = "Draft";
    this._policyCheckedFingerprint = "";
    this._policyReviewedFingerprint = "";
    this._policyCheck = null;
    this._policyPreview = null;
    this._policyError = "";
    this._policyBusy = false;
    this._policyConfirmation = null;
    this._policyLoaded = false;
    this._policyHistory = [];
    this._receiverTestName = "";
    this._receiverTestResult = "";
    this._policySyntheticText = '[\n  {"alertname":"FreezerTemperatureHigh","severity":"critical","rule_id":"example-rule"}\n]';
    this._beforeUnload = (event) => { if (this._dirty) { event.preventDefault(); event.returnValue = ""; } };
  }

  connectedCallback() {
    this._detached = false;
    globalThis.addEventListener?.("beforeunload", this._beforeUnload);
    this._syncLive = () => this._syncLiveUpdates();
    this.ownerDocument?.addEventListener("visibilitychange", this._syncLive);
    if (globalThis.IntersectionObserver) {
      this._intersecting = false;
      this._visibilityObserver = new IntersectionObserver(([entry]) => {
        this._intersecting = entry.isIntersecting;
        this._syncLiveUpdates();
      });
      this._visibilityObserver.observe(this);
    }
    this._syncLiveUpdates();
  }

  disconnectedCallback() {
    this._detached = true;
    globalThis.removeEventListener?.("beforeunload", this._beforeUnload);
    this.ownerDocument?.removeEventListener("visibilitychange", this._syncLive);
    this._visibilityObserver?.disconnect();
    this._stopLiveUpdates();
    this._closeEntityPicker();
    clearTimeout(this._validateTimer);
    this._activity = null;
    this._repair = null;
  }

  set hass(hass) {
    const previous = this._hass;
    this._hass = hass;
    const user = hass?.user;
    if (user && !this._panelUser) this._panelUser = { id: user.id, isAdmin: user.is_admin };
    const locked = Boolean(this._panelUser &&
      (user?.id !== this._panelUser.id || user?.is_admin !== this._panelUser.isAdmin));
    const identityChanged = locked !== Boolean(this._identityLocked);
    if (identityChanged) {
      this._identityLocked = locked;
      this._activity = null;
      this._repair = null;
      this._closeEntityPicker();
      this._renderedViewKey = null;
      this._render();
    } else if (user && !previous?.user && ["devices", "inspection"].includes(this._screen)) {
      this._render();
    }
    if (!locked && !this._detached) this._refreshRecipeChoices();
    if (!this._loaded && hass) {
      this._loaded = true;
      this._load();
    }
    if (previous?.connection !== hass?.connection || !previous || identityChanged) {
      this._syncLiveUpdates();
    }
  }

  _stopLiveUpdates() {
    const live = this._live;
    this._live = null;
    clearTimeout(this._worldRefreshTimer);
    this._worldRefreshTimer = null;
    if (!live) return;
    clearTimeout(live.poll);
    clearTimeout(live.retry);
    live.connection?.removeEventListener?.("ready", live.ready);
    live.connection?.removeEventListener?.("disconnected", live.disconnected);
    if (live.unsubscribe) void Promise.resolve().then(live.unsubscribe).catch(() => {});
  }

  _syncLiveUpdates() {
    const connection = this._hass?.connection;
    if (!this.isConnected || this._detached || !this._hass || this._identityLocked ||
        this._intersecting === false || this.ownerDocument?.hidden || this._workspace === "policy") {
      this._stopLiveUpdates();
      return;
    }
    if (this._live?.connection === connection && this._live) return;
    this._stopLiveUpdates();
    const live = this._live = { connection, subscribed: false };
    const armPoll = () => {
      clearTimeout(live.poll);
      if (this._live !== live) return;
      const delay = this._workspace === "intent" && this._worldHasTimers ? 5000
        : live.subscribed ? 60000 : 15000;
      live.poll = setTimeout(() => this._scheduleWorldRefresh(), delay);
    };
    live.armPoll = armPoll;
    const subscribe = async () => {
      if (this._live !== live || live.offline || live.subscribing ||
          live.unsubscribe || !connection?.subscribeMessage) return;
      clearTimeout(live.retry);
      live.subscribing = true;
      try {
        // HA restores established subscriptions on reconnect. Each server
        // subscription begins with an invalidation to cover missed changes.
        const unsubscribe = await connection.subscribeMessage(() => {
          if (this._live !== live) return;
          live.subscribed = true;
          this._scheduleWorldRefresh();
        }, { type: "intentional/subscribe_panel" });
        if (this._live === live) live.unsubscribe = unsubscribe;
        else await unsubscribe();
      } catch {
        if (this._live === live && !live.offline) live.retry = setTimeout(subscribe, 15000);
      } finally {
        live.subscribing = false;
      }
    };
    live.ready = () => {
      live.offline = false;
      void subscribe();
      this._scheduleWorldRefresh();
    };
    live.disconnected = () => {
      live.offline = true;
      live.subscribed = false;
      clearTimeout(live.retry);
      armPoll();
    };
    connection?.addEventListener?.("ready", live.ready);
    connection?.addEventListener?.("disconnected", live.disconnected);
    void subscribe();
    this._scheduleWorldRefresh();
    armPoll();
  }

  _liveReadInFlight(live) {
    return live.refreshing || (this._workspace === "intent" && this._worldPromise) ||
      (this._workspace === "alert" && (this._alertsFetching ||
        (this._selectedAlertId && this._detailFetching)));
  }

  _resumeLiveRefresh() {
    const live = this._live;
    if (live?.pending && !this._liveReadInFlight(live)) {
      live.pending = false;
      this._scheduleWorldRefresh();
    }
  }

  _scheduleWorldRefresh() {
    const live = this._live;
    if (!live) return;
    if (this._liveReadInFlight(live)) {
      live.pending = true;
      return;
    }
    if (this._worldRefreshTimer !== null) return;
    this._worldRefreshTimer = setTimeout(async () => {
      this._worldRefreshTimer = null;
      if (this._live !== live) return;
      if (this._liveReadInFlight(live)) {
        live.pending = true;
        return;
      }
      live.refreshing = true;
      try {
        if (this._workspace === "intent") await this._refreshWorld();
        else await Promise.all([
          this._loadAlerts({ background: true }),
          this._loadAlertDetail(this._selectedAlertId, { background: true }),
        ]);
      } finally {
        live.refreshing = false;
        if (this._live === live) {
          this._resumeLiveRefresh();
          live.armPoll();
        }
      }
    }, 250);
  }

  async _refreshWorld({ fresh = false } = {}) {
    if (this._worldPromise) {
      await this._worldPromise;
      if (!fresh) return;
    }
    clearTimeout(this._worldRefreshTimer);
    this._worldRefreshTimer = null;
    const request = this._loadRequest;
    this._worldPromise = (async () => {
      try {
        const world = await this._api("GET", "world");
        if (request !== this._loadRequest) return;
        this._world = world;
        this._worldHasTimers = (world?.authored_rules || []).some(rule =>
          rule.for_remaining_ms != null || rule.hold_after?.remaining_ms != null) ||
          (world?.targets || []).some(target =>
            target.manual_override?.remaining_ms != null || target.reconciliation?.retry?.remaining_ms != null ||
            target.rules?.some(rule => rule.for_remaining_ms != null || rule.hold_after?.remaining_ms != null));
        this._worldError = "";
        this._worldUpdatedAt = Date.now();
      } catch (err) {
        if (request === this._loadRequest) this._worldError = err.message || String(err);
      } finally {
        if (request === this._loadRequest) {
          this._worldPromise = null;
          if (!this._detached) this._render();
          const live = this._live;
          if (live && !live.refreshing) {
            this._resumeLiveRefresh();
            live.armPoll();
          }
        }
      }
    })();
    await this._worldPromise;
  }

  set narrow(value) {
    this._narrow = Boolean(value);
    this._render();
  }

  async _api(method, path, data) {
    if (this._identityLocked) throw new Error("Reopen Intentional after changing accounts.");
    if (this._hass?.callApi) {
      try {
        return await this._hass.callApi(method, `${API_BASE}/${path}`, data);
      } catch (err) {
        const body = err.body || err;
        const error = new Error(body.message || body.error || err.message || "Home Assistant request failed");
        error.body = body;
        error.status = err.status || err.status_code;
        throw error;
      }
    }
    const response = await fetch(`/api/${API_BASE}/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
      credentials: "same-origin",
    });
    const body = await response.json();
    if (!response.ok) {
      const error = new Error(body.message || (body.errors || []).join("; ") || body.error || response.statusText);
      error.body = body;
      error.status = response.status;
      throw error;
    }
    return body;
  }

  async _load() {
    const request = ++this._loadRequest;
    this._overviewReturn = null;
    this._deviceReturn = null;
    this._devicesOverviewReturn = null;
    this._worldPromise = null;
    this._world = null;
    this._worldError = "";
    this._loading = true;
    this._documentLoading = true;
    this._loadError = "";
    this._busy = true;
    this._error = "";
    this._render();
    if (this._workspace === "alert") void this._loadAlerts();
    this._historyLoaded = false;
    void this._api("GET", "health").then((health) => {
      if (request === this._loadRequest) { this._health = health; if (!this._detached) this._render(); }
    }).catch(() => {}); // Live world health remains authoritative.
    try {
      const worldRequest = this._refreshWorld();
      const document = await this._api("GET", "rules/document");
      if (request !== this._loadRequest) return;
      this._document = document;
      this._documentLoading = false;
      this._contents = document.contents || "";
      this._rules = this._ruleSummaries(this._contents);
      this._screen = "overview";
      this._selectedRuleId = "";
      this._selectedRuleContents = "";
      this._selectedRuleForm = null;
      this._editorMode = "visual";
      this._dirty = false;
      this._stage = "Draft";
      this._reviewedFingerprint = "";
      const linkedRule = new URLSearchParams(globalThis.location?.search || "").get("rule");
      if (linkedRule && this._uniqueRules().some(rule => rule.id === linkedRule)) {
        this._selectRule(linkedRule, {render:false, screen:"detail"});
      }
      this._render();
      await worldRequest;
    } catch (err) {
      if (request === this._loadRequest) this._loadError = this._error = err.message || String(err);
    } finally {
      if (request === this._loadRequest) {
        this._busy = false;
        this._loading = false;
        this._documentLoading = false;
        if (!this._detached) this._render();
      }
    }
  }

  async _loadAlerts({ background = false } = {}) {
    if (this._alertsFetching) return;
    this._alertsFetching = true;
    if (!background) this._alertsBusy = true;
    this._alertsError = "";
    try {
      const result = await this._api("GET", "alerts?scope=current");
      this._alerts = Array.isArray(result?.alerts) ? result.alerts : [];
      this._resolvedAlertTotal = result.resolved_total || 0;
    } catch (err) {
      this._alerts = [];
      this._alertsError = err.message || String(err);
    } finally {
      this._alertsFetching = false;
      this._resumeLiveRefresh();
      if (!background) this._alertsBusy = false;
      if (this._workspace === "alert" && !this._detached) this._render();
    }
  }

  async _loadAlertDetail(instanceId, { background = false } = {}) {
    if (!instanceId) return;
    if (background && this._detailFetching) return;
    const request = this._detailRequest = (this._detailRequest || 0) + 1;
    this._detailFetching = true;
    this._selectedAlertId = instanceId;
    if (!background) this._alertDetail = null;
    this._alertDetailError = "";
    if (!background) { this._alertsBusy = true; this._render(); }
    try {
      const detail = await this._api("GET", `alerts/${encodeURIComponent(instanceId)}`);
      if (request === this._detailRequest && this._selectedAlertId === instanceId) this._alertDetail = detail;
    } catch (err) {
      if (request === this._detailRequest) this._alertDetailError = err.message || String(err);
    } finally {
      if (request === this._detailRequest) {
        this._detailFetching = false;
        this._resumeLiveRefresh();
        if (!background) this._alertsBusy = false;
        if (!this._detached) this._render();
      }
    }
  }

  async _loadResolvedHistory({ reset = false } = {}) {
    if (this._resolvedBusy) return;
    this._resolvedBusy = true;
    this._resolvedError = "";
    if (reset) { this._resolvedAlerts = []; this._resolvedCursor = null; }
    this._render();
    try {
      const query = new URLSearchParams({scope: "resolved", limit: "25"});
      if (this._resolvedCursor) query.set("before", this._resolvedCursor);
      const result = await this._api("GET", `alerts?${query}`);
      this._resolvedAlerts = [...new Map([...this._resolvedAlerts, ...(result.alerts || [])].map(alert => [alert.instance_id, alert])).values()];
      this._resolvedAlertTotal = result.resolved_total || 0;
      this._resolvedCursor = result.next_cursor;
    } catch (err) { this._resolvedError = err.message || String(err); }
    finally { this._resolvedBusy = false; if (this._workspace === "alert") this._render(); }
  }

  async _mutateAlert(action) {
    const instanceId = this._selectedAlertId;
    if (!instanceId || this._alertsBusy) return;
    this._alertsBusy = true;
    this._alertDetailError = "";
    this._render();
    try {
      const path = `alerts/${encodeURIComponent(instanceId)}`;
      if (action === "acknowledge-alert") await this._api("POST", `${path}/acknowledge`, { comment: this._alertComment.trim() || null });
      if (action === "revoke-acknowledgment") await this._api("DELETE", `${path}/acknowledgment`);
      if (action === "silence-alert") {
        const reason = this._silenceReason.trim();
        if (!reason) throw new Error("A reason is required for the one-hour Silence.");
        await this._api("POST", `${path}/silence`, { reason, duration_ms: 3_600_000 });
      }
      this._alertComment = "";
      this._silenceReason = "";
      await this._loadAlerts();
      await this._loadAlertDetail(instanceId);
    } catch (err) {
      this._alertDetailError = err.message || String(err);
    } finally {
      this._alertsBusy = false;
      this._render();
    }
  }

  async _loadPolicy() {
    if (this._policyBusy) return;
    this._policyBusy = true;
    this._policyError = "";
    this._render();
    try {
      const [document, history] = await Promise.all([
        this._api("GET", "alerting/policy"),
        this._api("GET", "alerting/policy/history"),
      ]);
      this._policyDocument = document;
      this._policyContents = document.contents || "";
      this._policyStage = "Published";
      this._policyCheckedFingerprint = "";
      this._policyReviewedFingerprint = "";
      this._policyCheck = null;
      this._policyPreview = null;
      this._policyConfirmation = null;
      this._policyLoaded = true;
      this._policyHistory = history.history || [];
    } catch (err) {
      this._policyError = err.message || String(err);
    } finally {
      this._policyBusy = false;
      this._render();
    }
  }

  async _checkPolicy() {
    const contents = this._policyContents;
    const fingerprint = candidateFingerprint(contents);
    this._policyBusy = true;
    this._policyError = "";
    this._render();
    try {
      const result = await this._api("POST", "alerting/simulate", { contents, alerts: [] });
      if (candidateFingerprint(this._policyContents) !== fingerprint) return;
      this._policyCheck = result;
      this._policyCheckedFingerprint = fingerprint;
      this._policyReviewedFingerprint = "";
      this._policyPreview = null;
      this._policyStage = result.valid === false ? "Draft" : "Checked";
    } catch (err) {
      if (candidateFingerprint(this._policyContents) === fingerprint) this._policyError = err.message || String(err);
    } finally {
      this._policyBusy = false;
      this._render();
    }
  }

  async _reviewPolicy() {
    const contents = this._policyContents;
    const fingerprint = candidateFingerprint(contents);
    if (this._policyStage !== "Checked" || this._policyCheckedFingerprint !== fingerprint) return;
    let alerts;
    try {
      alerts = JSON.parse(this._policySyntheticText || "[]");
      if (!Array.isArray(alerts) || containsNonFiniteNumber(alerts)) throw new Error("expected a finite JSON array");
    } catch (err) {
      this._policyError = `Synthetic alerts JSON is invalid: ${err.message || err}`;
      this._render();
      return;
    }
    this._policyBusy = true;
    this._policyError = "";
    this._render();
    try {
      const result = await this._api("POST", "alerting/simulate", { contents, alerts });
      if (candidateFingerprint(this._policyContents) !== fingerprint) return;
      this._policyPreview = result;
      this._policyReviewedFingerprint = fingerprint;
      this._policyStage = result.valid === false ? "Draft" : "Reviewed";
    } catch (err) {
      if (candidateFingerprint(this._policyContents) === fingerprint) this._policyError = err.message || String(err);
    } finally {
      this._policyBusy = false;
      this._render();
    }
  }

  async _publishPolicy(confirmSpike = false) {
    const contents = this._policyContents;
    const fingerprint = candidateFingerprint(contents);
    if (this._policyStage !== "Reviewed" || this._policyReviewedFingerprint !== fingerprint) return;
    this._policyBusy = true;
    this._policyError = "";
    this._render();
    try {
      const saved = await this._api("PUT", "alerting/policy", {
        contents,
        expected_generation: this._policyDocument?.generation,
        ...(confirmSpike ? { confirm_spike: true } : {}),
      });
      if (candidateFingerprint(this._policyContents) !== fingerprint) return;
      this._policyDocument = { ...this._policyDocument, ...saved, contents };
      this._policyStage = "Published";
      this._policyCheckedFingerprint = "";
      this._policyReviewedFingerprint = "";
      this._policyConfirmation = null;
      try {
        const history = await this._api("GET", "alerting/policy/history");
        this._policyHistory = history.history || [];
      } catch (_err) { /* Publication succeeded; stale history can be retried safely. */ }
    } catch (err) {
      const body = err.body || err.response || err;
      if (body?.error === "confirmation_required") {
        this._policyConfirmation = body.preview || {};
        this._policyError = "";
      } else this._policyError = err.message || String(err);
    } finally {
      this._policyBusy = false;
      this._render();
    }
  }

  async _rollbackPolicy(generation) {
    if (!generation || !confirm("Restore this Alerting Policy generation?")) return;
    this._policyBusy = true;
    this._policyError = "";
    this._render();
    try {
      await this._api("POST", "alerting/policy/rollback", {
        generation,
        expected_generation: this._policyDocument?.generation,
      });
      this._policyBusy = false;
      await this._loadPolicy();
    } catch (err) {
      this._policyError = err.message || String(err);
    } finally {
      this._policyBusy = false;
      this._render();
    }
  }

  async _testReceiver() {
    const receiver = this._receiverTestName.trim();
    if (!receiver) return;
    this._policyBusy = true;
    this._receiverTestResult = "";
    this._render();
    try {
      const result = await this._api("POST", "alerting/test-receiver", { receiver });
      this._receiverTestResult = result.success
        ? `${result.destinations_tested} destination${result.destinations_tested === 1 ? "" : "s"} accepted the test.`
        : (result.results || []).map((item) => `${item.type}: ${item.status}${item.error_class ? ` (${item.error_class})` : ""}`).join("; ");
    } catch (err) {
      this._receiverTestResult = err.message || String(err);
    } finally {
      this._policyBusy = false;
      this._render();
    }
  }

  async _validate({ quiet = false } = {}) {
    clearTimeout(this._validateTimer);
    const request = ++this._validationRequest;
    this._localErrors = this._validateLocally();
    if (this._localErrors.length) {
      this._validation = { valid: false, errors: this._localErrors };
      if (!quiet) this._error = "Fix the highlighted fields before saving.";
      this._render();
      return false;
    }
    try {
      const contents = this._candidateContents();
      const validation = await this._api("POST", "validate", { contents });
      if (request !== this._validationRequest) return false;
      this._validation = validation;
      this._validatedContents = contents;
      this._validatedAuthoring = validation.authored_rules || [];
      // Draft validation must not replace the live ledger with unpublished rules.
      this._validatedRules = this._ruleSummaries(contents, validation.normalized || []);
      this._error = quiet ? this._error : "";
      const fingerprint = candidateFingerprint(contents);
      this._stage = validation.valid && this._stage === "Reviewed" && this._reviewedFingerprint === fingerprint ? "Reviewed" : validation.valid ? "Checked" : "Draft";
      return validation.valid;
    } catch (err) {
      if (request !== this._validationRequest) return false;
      this._validation = { valid: false, errors: [err.message || String(err)] };
      if (!quiet) this._error = "Validation failed";
      return false;
    } finally {
      if (request === this._validationRequest) this._render();
    }
  }

  _queueValidate() {
    clearTimeout(this._validateTimer);
    this._validateTimer = setTimeout(() => this._validate({ quiet: true }), 700);
  }

  async _review() {
    if (this._busy) return;
    const candidate = this._candidateContents();
    if (!(await this._validate())) {
      this.shadowRoot?.querySelector?.('[data-live-region="validation"] [role="alert"]')?.scrollIntoView({block: "center"});
      return;
    }
    if (this._candidateContents() !== candidate) return;
    const request = ++this._previewRequest;
    const fingerprint = candidateFingerprint(candidate);
    const published = this._document?.contents;
    const candidateRules = this._validation?.normalized;
    this._busy = true;
    if (this._stage === "Reviewed") this._stage = "Checked";
    this._reviewedFingerprint = "";
    this._preview = null;
    this._render();
    try {
      const preview = await this._api("POST", "preview", { contents: candidate, horizons_ms: [0, 60000] });
      if (request !== this._previewRequest || candidateFingerprint(this._candidateContents()) !== fingerprint) return;
      if (preview.valid === false || preview.errors?.length) {
        this._error = preview.errors?.map(formatValue).join(" · ") || "Preview failed. Check the draft and try again.";
        return;
      }
      if (!Array.isArray(preview.preview)) throw new Error("Candidate impact is unavailable. Try reviewing again.");
      const [world, baseline] = await Promise.all([
        optionalReviewComparison(this._api("GET", "world")),
        typeof published === "string" && Array.isArray(candidateRules)
          ? optionalReviewComparison(this._api("POST", "validate", { contents: published })) : null,
      ]);
      if (request !== this._previewRequest || candidateFingerprint(this._candidateContents()) !== fingerprint) return;
      this._preview = {
        ...preview,
        impact: compareReviewImpact(world, preview),
        modifierChanges: compareReviewModifiers(baseline?.valid ? baseline.normalized : null, candidateRules),
      };
      if (this._screen === "edit") this._screen = "review";
      this._reviewedFingerprint = fingerprint;
      this._stage = "Reviewed";
      this._error = "";
    } catch (err) {
      if (request === this._previewRequest) this._error = err.body?.errors?.map(formatValue).join(" · ") || err.message || String(err);
    } finally {
      this._busy = false;
      this._render();
    }
  }

  // Kept as an advanced API capability; publishing is gated by the richer preview review.
  async _dryRun() {
    if (!(await this._validate())) return null;
    return this._api("POST", "dry-run", { contents: this._candidateContents() });
  }

  async _simulate() {
    if (this._busy) return;
    const runHadFocus = this.shadowRoot.activeElement?.dataset.action === "simulate";
    this._busy = true;
    this._simulation = null;
    this._simulationError = "";
    this._render();
    try {
      const localErrors = this._validateLocally();
      if (localErrors.length) throw new Error(localErrors.join(" "));
      const scenario = this._scenarioMode === "advanced"
        ? parseSimulationJSON(this._timelineText)
        : buildSimulationScenario(this._scenarioSteps, this._scenarioSelectors);
      const contents = this._candidateContents();
      const result = await this._api("POST", "simulate", { ...scenario, contents });
      if (contents !== this._candidateContents()) {
        throw new Error("The draft changed during simulation. Run it again for the current draft.");
      }
      if (result.valid === false) throw new Error(result.errors?.join("; ") || "Simulation failed.");
      this._simulation = result;
    } catch (err) {
      this._simulationError = err.body?.errors?.join("; ") || err.message || String(err);
    } finally {
      this._busy = false;
      this._render();
      if (runHadFocus && !this.shadowRoot.activeElement) {
        this.shadowRoot.querySelector('[data-action="simulate"]')?.focus();
      }
    }
  }

  async _save() {
    const candidate = this._candidateContents();
    const fingerprint = candidateFingerprint(candidate);
    const expectedGeneration = this._document?.generation;
    if (this._busy) return;
    if (this._stage !== "Reviewed" || this._reviewedFingerprint !== fingerprint) {
      this._error = "Review the current changes before publishing.";
      this._render();
      return;
    }
    if (!(await this._validate()) || this._reviewedFingerprint !== fingerprint || candidateFingerprint(this._candidateContents()) !== fingerprint) return;
    this._busy = true;
    this._render();
    try {
      const saved = await this._api("PUT", "rules/document", {
        contents: candidate,
        expected_generation: expectedGeneration,
      });
      const newerCandidate = this._candidateContents();
      const editedDuringSave = candidateFingerprint(newerCandidate) !== fingerprint;
      this._document = saved;
      this._rules = this._ruleSummaries(saved.contents ?? candidate);
      this._contents = editedDuringSave && (this._editorMode === "document" || !this._selectedRuleId) ? newerCandidate : saved.contents || candidate;
      this._dirty = editedDuringSave;
      this._stage = editedDuringSave ? "Draft" : "Published";
      if (editedDuringSave) this._reviewedFingerprint = "";
      this._error = "";
      this._historyLoaded = false;
      await this._refreshWorld({ fresh: true });
      if (!editedDuringSave) {
        this._screen = "overview";
        const id = this._editorMode === "visual" ? this._selectedRuleForm?.id : this._selectedRuleId;
        if (id && extractRuleBlock(this._contents, id)) this._selectRule(id, { render: false, screen: "detail" });
      }
    } catch (err) {
      this._error = err.message || String(err);
    } finally {
      this._busy = false;
      this._render();
    }
  }

  async _loadHistory() {
    if (this._historyLoading) return;
    this._historyLoading = true;
    if (this._screen === "edit") this._render();
    const request = ++this._historyRequest;
    try {
      const history = await this._api("GET", "rules/history");
      if (request !== this._historyRequest) return;
      this._history = history.history || [];
      this._historyError = "";
    } catch (err) {
      if (request === this._historyRequest) this._historyError = err.message || String(err);
    } finally {
      this._historyLoading = false;
      this._historyLoaded = true;
    }
    if (request === this._historyRequest && this._screen === "edit" && !this._detached) this._render();
  }

  async _discoverMigrations() {
    if (this._dirty && !confirm("Discover automations while keeping your unsaved draft?")) return;
    this._busy = true;
    this._migration = { automations: [], selected: "", inspection: null, proposal: null, loading: "discover" };
    this._render();
    try {
      const result = await this._api("GET", "migrate-ha");
      this._migration = { automations: result.automations || [], selected: "", inspection: null, proposal: null, loading: "" };
      this._error = "";
    } catch (err) { this._error = err.message || String(err); }
    finally { this._busy = false; this._render(); }
  }

  async _inspectMigration(entityId) {
    const request = (this._migrationInspectionRequest || 0) + 1;
    this._migrationInspectionRequest = request;
    this._migration.selected = entityId;
    this._migration.inspection = null;
    this._migration.proposal = null;
    this._migration.loading = entityId ? "inspect" : "";
    if (!entityId) { this._migration.inspection = null; this._render(); return; }
    try {
      const inspection = await this._api("GET", `migrate-ha/${encodeURIComponent(entityId)}`);
      if (request !== this._migrationInspectionRequest || this._migration.selected !== entityId) return;
      this._migration.inspection = inspection; this._error = "";
    }
    catch (err) { if (request === this._migrationInspectionRequest) this._error = err.message || String(err); }
    if (request === this._migrationInspectionRequest) this._migration.loading = "";
    this._render();
  }

  async _proposeMigration() {
    if (!this._migration.selected) return;
    const entityId = this._migration.selected;
    const request = (this._migrationProposalRequest || 0) + 1;
    this._migrationProposalRequest = request;
    this._migration.loading = "propose";
    this._migration.proposal = null;
    try {
      const proposal = await this._api("POST", "migrate-ha/propose", { entity_id: entityId });
      if (request !== this._migrationProposalRequest || this._migration.selected !== entityId) return;
      this._migration.proposal = proposal; this._error = "";
    }
    catch (err) { if (request === this._migrationProposalRequest) this._error = err.message || String(err); }
    if (request === this._migrationProposalRequest) this._migration.loading = "";
    this._render();
  }

  _addMigrationProposal() {
    const proposal = this._migration.proposal;
    if (!proposal?.supported || !proposal?.merged_validation?.valid) return;
    if (this._dirty && !confirm("Replace the current unsaved draft with this migration proposal?")) return;
    this._screen = "edit";
    this._contents = proposal.merged_candidate;
    this._editorMode = "document";
    this._selectedRuleId = "";
    this._dirty = true;
    this._validation = proposal.merged_validation;
    this._timelineText = "[{\"states\":{}}]";
    this._scenarioMode = "visual";
    this._scenarioSteps = [newScenarioStep()];
    this._scenarioSelectors = [];
    this._simulationError = "";
    this._stage = "Checked";
    this._render();
  }

  async _reviewRollback(generation) {
    this._busy = true;
    this._render();
    try {
      this._rollbackReview = await this._api("GET", `rules/history/${encodeURIComponent(generation)}`);
    } catch (err) {
      this._error = err.message || String(err);
    } finally {
      this._busy = false;
      this._render();
    }
  }

  async _applyRollback() {
    const generation = this._rollbackReview?.generation;
    if (!generation || !confirm(`Restore generation ${generation.slice(0, 12)}? Unsaved editor changes will be discarded.`)) return;
    this._busy = true; this._render();
    try {
      await this._api("POST", "rules/rollback", { generation, expected_generation: this._document?.generation });
      this._rollbackReview = null;
      await this._load();
    } catch (err) { this._error = err.message || String(err); }
    finally { this._busy = false; this._render(); }
  }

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
        ${this._recipeOptions(role).map(([id, label]) => `<option value="${id}">${escapeHtml(label)}</option>`).join("")}
      </select></div>`;
    return `<details class="advanced editor-disclosure" data-editor-disclosure="recipes" data-focus-key="rule-recipes">
      <summary>Starter recipes</summary>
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
    if (!allRules.length) return `<div class="empty">No rules yet. Use Create or import below.</div>`;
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
      <div class="actions device-entry"><button class="secondary" data-action="show-devices" ${this._documentLoading ? "disabled" : ""}>Browse devices</button> <button class="secondary" data-action="inspect-rules" ${!this._document || this._documentLoading ? "disabled" : ""}>Inspect rules</button></div>
      <div class="ledger">${this._renderRules(rules)}</div>
      <details class="create" data-key="create"><summary>Create or import</summary><div class="actions"><button data-action="new-rule">Create Rule</button><button class="secondary" data-action="show-document">Import or edit document YAML</button><button class="secondary" data-action="migration-discover">Migrate HA automation</button></div>${this._renderMigration()}</details>
    </section>`;
  }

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

  _editSection(section) {
    this._screen = "edit";
    this._render();
    const element = this.shadowRoot.querySelector(`[data-edit-section="${selectorEscape(section)}"]`) || this.shadowRoot.querySelector(".yaml-editor");
    for (let parent = element; parent; parent = parent.parentElement) {
      if (parent.matches("details")) parent.open = true;
    }
    element?.scrollIntoView({ block: "start" });
    (element?.matches("textarea") ? element : element?.querySelector("input, select, textarea"))?.focus({ preventScroll: true });
    this._queueValidate();
  }

  async _clearOverride(target) {
    const projection = this._world?.targets?.find(item => item.target === target);
    if (!projection?.manual_override || this._busy) return;
    const revealed = projection.manual_override.revealed_after_withdrawal;
    if (!confirm(`Resume rule control for ${this._friendlyName(target)}? ${revealed ? `Current rules would request ${formatValue(revealed.value)}.` : "The manual override will be cleared."}`)) return;
    this._busy = true;
    this._render();
    try {
      if (!this._hass?.callService) throw new Error("Open this panel inside Home Assistant to resume rule control.");
      await this._hass.callService("intentional", "clear", { target });
      this._error = "";
      await this._refreshWorld({ fresh: true });
    } catch (err) { this._error = err.message || String(err); }
    finally { this._busy = false; this._render(); }
  }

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
    if (navigate) {
      const title = this.shadowRoot.querySelector("h1, h2");
      if (title) {
        title.tabIndex = -1;
        title.focus({ preventScroll: true });
        this.shadowRoot.querySelector("main").scrollIntoView({ block: "start" });
      }
    }
  }

  _bindEvents(preserveEditor = false) {
    this._bindEntityPicker(preserveEditor);
    const listen = (node, event, callback) => { if (node) node[`on${event}`] = callback; };
    listen(this.shadowRoot.querySelector('[data-editor-disclosure="recipes"]'), "toggle", () => this._refreshRecipeChoices());
    const activityFilters = this.shadowRoot.querySelector(".activity-filters");
    listen(activityFilters, "input", () => {
      this._activity.target = activityFilters.elements.target.value;
      this._activity.hours = activityFilters.elements.hours.value;
    });
    listen(activityFilters, "submit", event => {
      event.preventDefault();
      void this._loadActivity(activityFilters.elements.target.value, activityFilters.elements.hours.value);
    });
    listen(this.shadowRoot.querySelector("#inspection-search"), "input", event => { this._inspectionSearch = event.target.value; this._render(); });
    for (const select of this.shadowRoot.querySelectorAll("[data-repair-choice]")) {
      listen(select, "change", () => this._activeRepair()?.choices.set(select.dataset.repairChoice, select.value));
    }
    listen(this.shadowRoot.querySelector("#inspection-filter"), "change", event => { this._inspectionFilter = event.target.value; this._render(); });
    listen(this.shadowRoot.querySelector("#device-search"), "input", event => { this._deviceSearch = event.target.value; this._render(); });
    listen(this.shadowRoot.querySelector('[data-rule-search]'), "input", event => { this._ruleSearch = event.target.value; this._render(); });
    listen(this.shadowRoot.querySelector('[data-rule-phase]'), "change", event => { this._rulePhaseFilter = event.target.value; this._render(); });
    listen(this.shadowRoot.querySelector('[data-rule-group]'), "change", event => { this._ruleGroupFilter = event.target.value; this._render(); });
    listen(this.shadowRoot.querySelector('[data-live-region="inspector"]'), "toggle", event => {
      if (event.target.open && !this._historyLoaded && !this._historyLoading) void this._loadHistory();
    });
    listen(this.shadowRoot.querySelector("[data-guided-fields]"), "input", event => {
      this._updateGuidedField(Number(event.target.dataset.guidedField), event.target.value);
    });
    if (!preserveEditor) listen(this.shadowRoot.querySelector("textarea.yaml-editor"), "input", (event) => {
      if (this._editorMode === "document") this._contents = event.target.value;
      else this._selectedRuleContents = event.target.value;
      this._markDirty();
    });
    listen(this.shadowRoot.querySelector("[data-timeline]"), "input", (event) => {
      this._timelineText = event.target.value;
      this._clearScenarioFeedback();
    });
    listen(this.shadowRoot.querySelector("[data-scenario-mode]"), "change", (event) => {
      this._scenarioMode = event.target.value;
      this._clearScenarioFeedback();
      this._render();
    });
    this.shadowRoot.querySelectorAll("[data-scenario-field]").forEach((input) => listen(input, "input", () => {
      const { step, group, index, scenarioField } = input.dataset;
      const model = step === undefined ? this._scenarioSelectors : this._scenarioSteps[Number(step)];
      const row = group ? model[group][Number(index)] : step === undefined ? model[Number(index)] : model;
      if (scenarioField === "advance") {
        // A malformed number can have the same empty value as an omitted advance.
        row.advance = input.validity.badInput ? null : input.value;
      } else {
        row[scenarioField] = input.type === "checkbox" ? input.checked : input.value;
      }
      this._clearScenarioFeedback();
    }));
    listen(this.shadowRoot.querySelector("[data-policy-yaml]"), "input", (event) => {
      this._policyContents = event.target.value;
      this._policyStage = "Draft";
      this._policyCheckedFingerprint = "";
      this._policyReviewedFingerprint = "";
      this._policyCheck = null;
      this._policyPreview = null;
      this._policyConfirmation = null;
      this._render();
    });
    listen(this.shadowRoot.querySelector("[data-policy-alerts]"), "input", (event) => {
      this._policySyntheticText = event.target.value;
      if (this._policyStage === "Reviewed") this._policyStage = "Checked";
      this._policyReviewedFingerprint = "";
      this._policyPreview = null;
      this._render();
    });
    listen(this.shadowRoot.querySelector("[data-receiver-test-name]"), "input", (event) => {
      this._receiverTestName = event.target.value;
    });
    if (!preserveEditor) listen(this.shadowRoot.querySelector("[data-form-root]"), "input", (event) => this._onFormInput(event));
    if (!preserveEditor) listen(this.shadowRoot.querySelector("[data-form-root]"), "change", (event) => this._onFormInput(event));
    listen(this.shadowRoot.querySelector("[data-alert-comment]"), "input", (event) => { this._alertComment = event.target.value; });
    listen(this.shadowRoot.querySelector("[data-silence-reason]"), "input", (event) => { this._silenceReason = event.target.value; });
    this.shadowRoot.querySelectorAll("[data-action]").forEach((button) => {
      if (!preserveEditor || !button.closest("[data-editor-region]")) listen(button, "click", () => this._handleAction(button));
    });
    this.shadowRoot.querySelectorAll("[data-rule-id]:not([data-action])").forEach((button) => listen(button, "click", () => {
      if (this._screen === "overview" && this._workspace === "intent") {
        this._overviewReturn = {
          id: button.dataset.ruleId,
          view: captureViewState(this.shadowRoot),
          expanded: new Map([...this.shadowRoot.querySelectorAll(".overview details[data-key]")].map(node => [node.dataset.key, node.open])),
        };
      }
      if (this._screen === "devices") {
        const saved = this._captureDeviceNavigation(button);
        this._selectRule(button.dataset.ruleId, { render: false });
        if (this._screen === "detail") {
          this._deviceReturn = saved;
          this._render();
        }
      } else {
        this._selectRule(button.dataset.ruleId);
      }
    }));
    this.shadowRoot.querySelectorAll("[data-rollback]").forEach((button) => listen(button, "click", () => this._reviewRollback(button.dataset.rollback)));
    listen(this.shadowRoot.querySelector("[data-migration-select]"), "change", (event) => this._inspectMigration(event.target.value));
  }

  _captureDeviceNavigation(button) {
    const scope = button.closest("details") || this.shadowRoot;
    const links = [...scope.querySelectorAll("button[data-rule-id]")];
    return {
      view: captureViewState(this.shadowRoot),
      expanded: new Map([...this.shadowRoot.querySelectorAll("details[data-key]")].map(node => [node.dataset.key, node.open])),
      target: button.closest("details")?.dataset.key,
      ruleId: button.dataset.ruleId,
      occurrence: links.filter(link => link.dataset.ruleId === button.dataset.ruleId).indexOf(button),
    };
  }

  _restoreDeviceNavigation(saved) {
    if (!saved) return;
    for (const node of this.shadowRoot.querySelectorAll("details[data-key]")) {
      if (saved.expanded.has(node.dataset.key)) node.open = saved.expanded.get(node.dataset.key);
    }
    const target = saved.target && this.shadowRoot.querySelector(`details[data-key="${selectorEscape(saved.target)}"]`);
    if (saved.target) {
      const links = target ? [...target.querySelectorAll("button[data-rule-id]")].filter(button => button.dataset.ruleId === saved.ruleId) : [];
      const focus = links[saved.occurrence] || target?.querySelector("summary") || this.shadowRoot.querySelector("#device-search");
      focus?.focus({ preventScroll: true });
    }
    restoreViewState(this.shadowRoot, saved.view);
  }

  _onFormInput(event) {
    const form = this._selectedRuleForm;
    if (!form) return;
    const target = event.target;
    const recipeControls = target.closest("[data-editor-disclosure=recipes]");
    if (recipeControls) {
      if (target.hasAttribute("data-recipe-entity")) recipeControls.querySelector("[data-recipe-status]").textContent = "";
      if (event.type === "change" && target.hasAttribute("data-recipe-name")) {
        this._recipeName = target.value;
        this._render({ replaceEditor: true });
      }
      return;
    }
    this._formEdited = true;
    if (target.dataset.field && !target.dataset.field.startsWith("alert")) {
      form[target.dataset.field] = target.dataset.field === "enabled" ? target.value === "true" : target.value;
    }
    const conditionIndex = nearestIndex(target, "conditionIndex");
    if (target.dataset.conditionField && conditionIndex >= 0) form.conditions[conditionIndex][target.dataset.conditionField] = target.value;
    const holdIndex = nearestIndex(target, "holdIndex");
    if (target.dataset.holdField && holdIndex >= 0) {
      const map = { entity: "holdEntity", operator: "holdOperator", value: "holdValue" };
      form[map[target.dataset.holdField]] = target.value;
    }
    const intentIndex = nearestIndex(target, "intentIndex");
    if (target.dataset.intentField && intentIndex >= 0) form.intents[intentIndex][target.dataset.intentField] = target.value;
    const fieldIndex = nearestIndex(target, "fieldIndex");
    if (target.dataset.intentFieldRow && intentIndex >= 0 && fieldIndex >= 0) form.intents[intentIndex].fields[fieldIndex][target.dataset.intentFieldRow] = target.value;
    const group = target.closest("[data-target-group]");
    const groupValue = target.hasAttribute("data-target-group-value");
    if (groupValue) {
      const field = Number(group.dataset.groupField);
      for (const index of group.dataset.targetGroup.split(",").map(Number)) {
        form.intents[index].fields[field].value = target.value;
        const member = group.querySelector(`[data-focus-key="intent-${index}-field-${field}-value"]`);
        if (member) member.value = target.value;
      }
    }
    const effectIndex = nearestIndex(target, "effectIndex");
    if (target.dataset.effectField && effectIndex >= 0) form.effects[effectIndex][target.dataset.effectField] = target.value;
    const alertFields = { alertName: "name", alertSeverity: "severity", alertSummary: "summary", alertDescription: "description", alertMode: "mode", alertFor: "for", alertResolveAfter: "resolveAfter", alertStaleAfter: "staleAfter", alertLabels: "labels" };
    const alertIndex = nearestIndex(target, "alertIndex");
    const alert = alertIndex === 0 ? form.alert : (form.alerts || [])[alertIndex - 1];
    if (alert && target.dataset.field && alertFields[target.dataset.field]) alert[alertFields[target.dataset.field]] = target.value;
    const escalationIndex = nearestIndex(target, "alertEscalationIndex");
    if (alert && target.dataset.alertEscalationField && escalationIndex >= 0) alert.escalations[escalationIndex][target.dataset.alertEscalationField] = target.value;
    this._syncEditorShortcuts(target, conditionIndex, intentIndex, fieldIndex);
    const source = this.shadowRoot.querySelector("[data-rule-source]");
    if (source) {
      const yaml = this._visualRuleSource();
      source.textContent = yaml ?? "Fix the draft fields to see its YAML.";
      this.shadowRoot.querySelector('[data-form-root] [data-action="show-yaml-rule"]').disabled = yaml === null;
    }
    this._markDirty();
    if (event.type === "change" && !target.dataset.editorShortcut && (
      ["conditionMode", "holdMode", "alertMode"].includes(target.dataset.field) || target.dataset.conditionField ||
      target.dataset.holdField === "entity" || target.dataset.intentField === "target" || target.dataset.intentFieldRow ||
      groupValue || (group && target.dataset.intentField)
    )) this._render({ replaceEditor: true });
  }

  _markDirty() {
    this._validationRequest += 1;
    this._previewRequest += 1;
    this._dirty = true;
    this._validation = null;
    this._preview = null;
    this._simulation = null;
    this._stage = "Draft";
    this._reviewedFingerprint = "";
    this._queueValidate();
    const review = this.shadowRoot.querySelector('[data-action="review"]');
    if (review) review.disabled = this._busy;
    const save = this.shadowRoot.querySelector('[data-action="save"]');
    if (save) save.disabled = true;
  }

  _handleAction(button) {
    const action = button.dataset.action;
    if (action === "toggle-target-group") {
      const open = button.getAttribute("aria-expanded") === "true";
      const members = button.closest("[data-target-group]").dataset.targetGroup.split(",").map(Number);
      for (const index of members) {
        const intent = this._selectedRuleForm.intents[index];
        if (open) this._openTargetIntents.delete(intent);
        else this._openTargetIntents.add(intent);
      }
      this._render({ replaceEditor: true });
      return;
    }
    if (action === "switch-workspace") {
      this._workspace = button.dataset.workspace;
      this._stopLiveUpdates();
      this._syncLiveUpdates();
      if (this._workspace === "alert") void this._loadAlerts();
      if (this._workspace === "intent") void this._refreshWorld();
      this._render();
      return;
    }
    if (action === "open-alert-rule") {
      this._deviceReturn = null;
      this._workspace = "intent";
      this._selectRule(button.dataset.ruleId);
      return;
    }
    if (action === "open-alert-detail") {
      this._workspace = "alert";
      this._loadAlertDetail(button.dataset.instanceId);
    }
    if (action === "back-alerts") { this._selectedAlertId = ""; this._alertDetail = null; this._alertDetailError = ""; this._render(); }
    if (action === "reload-alert-detail") this._loadAlertDetail(this._selectedAlertId);
    if (["acknowledge-alert", "revoke-acknowledgment", "silence-alert"].includes(action)) this._mutateAlert(action);
    if (action === "reload" && (!this._dirty || confirm("Discard unsaved editor changes and reload?"))) this._load();
    if (action === "reload-alerts") this._loadAlerts();
    if (action === "clear-filters") { this._ruleSearch = ""; this._rulePhaseFilter = "all"; this._ruleGroupFilter = "all"; this._render(); }
    if (action === "toggle-resolved") { this._resolvedAlertsVisible = !this._resolvedAlertsVisible; if (this._resolvedAlertsVisible && !this._resolvedAlerts.length) void this._loadResolvedHistory({reset: true}); this._render(); }
    if (action === "more-resolved") void this._loadResolvedHistory();
    if (action === "refresh-resolved") void this._loadResolvedHistory({reset: true});
    if (action === "refresh-world") void this._refreshWorld();
    if (action === "edit-section") this._editSection(button.dataset.section);
    if (action === "open-entity") this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: button.dataset.entityId }, bubbles: true, composed: true }));
    if (action === "clear-override") void this._clearOverride(button.dataset.target);
    if (action === "reload-policy") this._loadPolicy();
    if (action === "policy-check") this._checkPolicy();
    if (action === "policy-review") this._reviewPolicy();
    if (action === "policy-publish") this._publishPolicy();
    if (action === "policy-confirm-spike") this._publishPolicy(true);
    if (action === "policy-rollback") this._rollbackPolicy(button.dataset.generation);
    if (action === "policy-test-receiver") this._testReceiver();
    if (action === "save") this._save();
    if (action === "validate") this._validate();
    if (action === "review") this._review();
    if (action === "resume-edit") {
      this._screen = "edit";
      this._preview = null;
      this._reviewedFingerprint = "";
      this._stage = "Draft";
      this._render();
    }
    if (action === "simulate") this._simulate();
    if (action.startsWith("scenario-")) this._editScenario(button);
    if (action === "migration-discover") this._discoverMigrations();
    if (action === "migration-propose") this._proposeMigration();
    if (action === "migration-add") this._addMigrationProposal();
    if (action === "rollback-apply") this._applyRollback();
    if (action === "new-rule") this._newRule();
    if (action === "use-recipe") this._useRuleRecipe(button);
    if (action === "show-document") this._showDocument();
    if (action === "show-guided-fields") this._showGuidedFields();
    if (action === "guided-document") this._showGuidedDocument();
    if (action === "show-yaml-rule") this._showYamlRule();
    if (action === "show-visual-rule") this._showVisualRule();
    if (action === "leave-edit" && (!this._dirty || confirm("Leave the editor? Your unsaved draft will be preserved."))) {
      this._screen = button.dataset.destination;
      this._error = "";
      this._render();
    }
    if (action === "continue-draft") { this._screen = "edit"; this._render(); }
    if (action === "open-activity") {
      this._openActivity(button.dataset.target || "");
      return;
    }
    if (action === "close-activity") {
      const target = this._activity.entryTarget;
      this._activity = null;
      this._render();
      const entry = [...this.shadowRoot.querySelectorAll('[data-action="open-activity"]')]
        .find(node => (node.dataset.target || "") === target);
      if (entry?.closest("details")) entry.closest("details").open = true;
      entry?.focus();
      return;
    }
    if (action === "inspect-rules" && this._document) {
      this._inspectionReturn = this._captureDeviceNavigation(button);
      this._inspectionSearch = "";
      this._inspectionFilter = "all";
      this._screen = "inspection";
      void this._inspectRules();
      return;
    }
    if (action === "inspection-retry") {
      void this._inspectRules();
      this.shadowRoot.querySelector("#inspection-search").focus();
    }
    if (action === "repair-scan" && !this._activeRepair()?.loading) void this._scanRepair();
    if (action === "repair-evidence") {
      const run = this._activeRepair();
      if (run) {
        run.historyTarget = this.shadowRoot.querySelector("#repair-history-target")?.value;
        void this._repairEvidence(run.historyTarget);
      }
    }
    if (action === "repair-draft") {
      this._draftRepair(button.dataset.target, this.shadowRoot.getElementById(button.dataset.select)?.value);
    }
    if (action === "repair-editor" && this._activeRepair()) this._openRepairEditor();
    if (action === "inspection-back") {
      this._repair = null;
      this._inspectionRequest = null;
      this._screen = "overview";
      this._render();
      this._restoreDeviceNavigation(this._inspectionReturn);
      this._inspectionReturn = null;
      return;
    }
    if (action === "show-devices") {
      this._devicesOverviewReturn = this._captureDeviceNavigation(button);
      this._screen = "devices";
      this._render();
      return;
    }
    if (action === "devices-overview") {
      this._screen = "overview";
      this._render();
      this._restoreDeviceNavigation(this._devicesOverviewReturn);
      this._devicesOverviewReturn = null;
      return;
    }
    if (action === "back" && this._deviceReturn) {
      const saved = this._deviceReturn;
      this._deviceReturn = null;
      this._screen = "devices";
      this._render();
      this._restoreDeviceNavigation(saved);
      return;
    }
    if (action === "back") {
      this._screen = "overview";
      this._render();
      const saved = this._overviewReturn;
      this._overviewReturn = null;
      if (saved) {
        for (const node of this.shadowRoot.querySelectorAll(".overview details[data-key]")) {
          if (saved.expanded.has(node.dataset.key)) node.open = saved.expanded.get(node.dataset.key);
        }
        const previous = this.shadowRoot.querySelector(`button.rule[data-rule-id="${selectorEscape(saved.id)}"]`);
        if (previous) {
          const section = previous.closest("details");
          if (section) section.open = true;
          restoreViewState(this.shadowRoot, saved.view);
          previous.focus({preventScroll: true});
          previous.scrollIntoView({block: "nearest"});
        }
      }
    }
    if (action === "edit-rule") {
      if (this._editorMode === "yaml" && this._visualModeError && !this._dirty && this._availableGuidedFields().length) {
        this._showGuidedFields();
      } else {
        this._screen = "edit";
        this._render();
        this._queueValidate();
      }
    }
    if (action === "add-condition") this._mutateForm((form) => form.conditions.push({ entity: "", operator: "is", value: "on" }));
    if (action === "remove-condition") this._mutateForm((form) => form.conditions.splice(Number(button.dataset.index), 1));
    if (action === "add-intent") this._mutateForm((form) => form.intents.push({ target: "", fields: [{ name: "state", operator: "value", value: "on" }], transitionAssert: "", transitionChange: "", transitionWithdraw: "", ttl: "", manualOverrideTtl: "", linger: "", easing: "linear" }));
    if (action === "remove-intent") this._mutateForm((form) => form.intents.splice(Number(button.dataset.index), 1));
    if (action === "add-intent-field") this._mutateForm((form) => form.intents[Number(button.dataset.index)].fields.push({ name: "", operator: "value", value: "" }));
    if (action === "remove-intent-field") this._mutateForm((form) => form.intents[Number(button.dataset.intentIndex)].fields.splice(Number(button.dataset.fieldIndex), 1));
    if (action === "add-effect") this._mutateForm((form) => form.effects.push({ service: "", target: "", data: "" }));
    if (action === "remove-effect") this._mutateForm((form) => form.effects.splice(Number(button.dataset.index), 1));
    if (action === "add-alert") this._mutateForm((form) => { if (!form.alert) form.alert = emptyAlertForm(); else (form.alerts ||= []).push(emptyAlertForm()); });
    if (action === "remove-alert") this._mutateForm((form) => {
      const index = Number(button.dataset.alertIndex || 0);
      const alerts = [form.alert, ...(form.alerts || [])].filter(Boolean);
      alerts.splice(index, 1);
      form.alert = alerts[0] || null;
      form.alerts = alerts.slice(1);
    });
    if (action === "add-alert-escalation") this._mutateForm((form) => {
      const index = Number(button.dataset.alertIndex || 0);
      const alert = index === 0 ? form.alert : (form.alerts || [])[index - 1];
      alert?.escalations.push({ after: "", severity: "warning" });
    });
    if (action === "remove-alert-escalation") this._mutateForm((form) => {
      const alertIndex = Number(button.dataset.alertIndex || 0);
      const alert = alertIndex === 0 ? form.alert : (form.alerts || [])[alertIndex - 1];
      alert?.escalations.splice(Number(button.dataset.index), 1);
    });
  }

  _mutateForm(mutator) {
    if (!this._selectedRuleForm) return;
    mutator(this._selectedRuleForm);
    this._formEdited = true;
    this._markDirty();
    this._render({ replaceEditor: true });
  }
}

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

function inputField(label, field, value, placeholder = "", help = "") {
  return `<label class="field"><span>${escapeHtml(label)}</span><input data-field="${field}" data-focus-key="field-${field}" name="${field}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}">${help ? `<small>${escapeHtml(help)}</small>` : ""}</label>`;
}

function intentInputField(label, field, value, placeholder = "", help = "", index = 0) {
  return `<label class="field"><span>${escapeHtml(label)}</span><input data-intent-field="${field}" data-focus-key="intent-${index}-${field}" name="${field}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}">${help ? `<small>${escapeHtml(help)}</small>` : ""}</label>`;
}

function selectField(label, field, value, options) {
  return `<label class="field"><span>${escapeHtml(label)}</span><select data-field="${field}" data-focus-key="field-${field}" name="${field}">${options.map(([optionValue, text]) => `<option value="${optionValue}" ${String(value) === optionValue ? "selected" : ""}>${escapeHtml(text)}</option>`).join("")}</select></label>`;
}

function operatorSelect(attribute, selected) {
  const operators = ["is", "is_not", "lt", "lte", "gt", "gte", "in", "not_in", "contains", "exists"];
  return `<select ${attribute}>${operators.map((op) => `<option value="${op}" ${op === selected ? "selected" : ""}>${op}</option>`).join("")}</select>`;
}

function fieldOperatorSelect(selected, focusKey = "") {
  const operators = [["value", "Set"], ["min", "Minimum"], ["max", "Maximum"], ["offset", "Offset"], ["multiply", "Multiply"]];
  return `<select data-intent-field-row="operator"${focusKey ? ` data-focus-key="${focusKey}"` : ""}>${operators.map(([op, label]) => `<option value="${op}" ${op === selected ? "selected" : ""}>${label}</option>`).join("")}</select>`;
}

function yamlScalar(value) {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  const text = String(value ?? "").trim();
  if (!text) return "''";
  if (/^(true|false|on|off|null|yes|no)$/i.test(text)) return JSON.stringify(text);
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  if (/^\[[^\n]*\]$/.test(text)) return text;
  if (/^[A-Za-z0-9_.:\/-]+$/.test(text)) return text;
  return JSON.stringify(text);
}

function stripQuotes(value) {
  return String(value ?? "").trim().replace(/^['"]|['"]$/g, "");
}

function nearestIndex(target, key) {
  const node = target.closest(`[data-${kebab(key)}]`);
  return node ? Number(node.dataset[key]) : -1;
}

function kebab(value) { return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`); }
function capitalize(value) { return value.charAt(0).toUpperCase() + value.slice(1); }
function escapeRegExp(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function escapeHtml(value) { return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;"); }

function classifyRulePhase(rule) {
  if (rule.enabled === false || rule.paused) return { section: "disabled", text: rule.paused ? "Paused" : "Disabled" };
  if (rule.error || rule.blocked_by?.length || rule.drift || rule.projectionIssue) return { section: "attention", text: rule.drift ? "Needs alignment" : rule.blocked_by?.length ? "Blocked" : "Needs attention" };
  if (rule.statusKnown === false) return { section: "waiting", text: "Live status not reported yet" };
  if (rule.active || rule.active_intent_count || ["active", "held", "lingering"].includes(rule.phase)) return { section: "active", text: rule.phase === "held" || rule.phase === "lingering" ? "Keeping desired state" : "Active now" };
  if (rule.phase === "pending" || rule.for_remaining_ms != null) return { section: "waiting", text: "Waiting for conditions to settle" };
  return { section: "waiting", text: "Waiting for its situation" };
}

function describeCondition(rule) {
  if (rule?.presentation) return rule.presentation.condition;
  const form = rule?.form || rule;
  const conditions = form?.conditions || [];
  if (!conditions.length) return "Whenever this Rule is enabled";
  const joiner = form.conditionMode === "any" ? " or " : " and ";
  return conditions.map((item) => `${item.entity} ${item.operator === "is" ? "is" : item.operator} ${item.value}`).join(joiner);
}

function describeIntent(rule) {
  if (rule?.presentation) return rule.presentation.output;
  const intents = rule?.form?.intents || rule?.intents || [];
  if (!intents.length && rule?.form?.alert) return `assert Alert ${rule.form.alert.name || "output"}`;
  if (!intents.length) return "run its Effects";
  return intents.map((intent) => `${intent.target} should ${intent.fields.map((field) => `${field.name} ${field.operator === "value" ? "be" : field.operator} ${field.value}`).join(" and ")}`).join("; ");
}

function describeRule(rule) {
  return `${describeCondition(rule)} → ${describeIntent(rule)}.`;
}

function readableScalar(value) {
  return value === true ? "on" : value === false ? "off" : value != null && typeof value === "object" ? JSON.stringify(value) : String(value ?? "unknown");
}

function describeConditionTree(value) {
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "Always while enabled" : "Never";
  if (Array.isArray(value)) return value.map(describeConditionTree).join(" AND ");
  if (!value || typeof value !== "object") return "Condition unavailable — view source";
  return Object.entries(value).map(([key, child]) => {
    if (["all", "any", "none", "not"].includes(key)) {
      const parts = (Array.isArray(child) ? child : [child]).map(describeConditionTree);
      return `${["none", "not"].includes(key) ? "NOT " : ""}(${parts.join(key === "all" ? " AND " : " OR ")})`;
    }
    if (key === "for") return `for ${readableScalar(child)}`;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      const operators = {is: "is", is_not: "is not", gt: ">", gte: "≥", lt: "<", lte: "≤"};
      return Object.entries(child).map(([op, expected]) => `${key} ${operators[op] || op} ${readableScalar(expected)}`).join(" AND ");
    }
    return `${key} is ${readableScalar(child)}`;
  }).join(" AND ");
}

function rulePresentation(definition) {
  if (!definition) return {condition: "Condition not parsed — view source", output: "Outputs not parsed — view source", intents: [], evidence: []};
  const condition = definition.while ?? definition.observe ?? definition.when ?? true;
  const intents = [], outputs = [], evidence = [];
  const visit = node => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    for (const [key, value] of Object.entries(node)) {
      if (["all", "any", "none", "not"].includes(key)) visit(value);
      else if (key.includes(".")) evidence.push({entity: key, expected: readableScalar(value)});
    }
  };
  visit(condition);
  for (const emit of Array.isArray(definition.emit) ? definition.emit : definition.emit ? [definition.emit] : []) {
    if (!emit.target) continue;
    const fields = [];
    for (const operation of ["set", "cap", "floor", "offset", "multiply"]) {
      for (const [field, value] of Object.entries(emit[operation] || {})) fields.push(`${field} ${operation === "set" ? "=" : operation} ${readableScalar(value)}`);
    }
    intents.push({target: emit.target, requested: fields.join(", ") || "See source"});
  }
  for (const [target, fields] of Object.entries(definition.intent || {})) {
    if (!target.includes(".")) { outputs.push(target === "suppress" ? "Suppresses other rules" : `${target}: see source`); continue; }
    const requested = Object.entries(fields || {}).filter(([key]) => !["apply", "ttl", "manual_override_ttl", "linger", "easing"].includes(key)).map(([key, value]) => `${key} = ${readableScalar(value)}`).join(", ");
    intents.push({target, requested});
  }
  outputs.unshift(...intents.map(item => `${item.target}: ${item.requested}`));
  const alerts = Array.isArray(definition.alert) ? definition.alert : definition.alert ? [definition.alert] : [];
  outputs.push(...alerts.map(alert => `Alert: ${alert.name || "unnamed"}`));
  const effects = Array.isArray(definition.effect) ? definition.effect : definition.effect ? [definition.effect] : [];
  outputs.push(...effects.map(effect => `Effect: ${effect.service || effect.action || "see source"}`));
  return {condition: describeConditionTree(condition), output: outputs.join("; ") || "No outputs", intents, evidence};
}

function formatRemaining(ms) {
  if (ms == null) return "without a time limit";
  if (ms <= 0) return "due now";
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `in ${seconds}s`;
  if (seconds < 3600) return `in ${Math.ceil(seconds / 60)}m`;
  return `in ${Math.ceil(seconds / 3600)}h`;
}

function explainRuleStatus(rule) {
  if (rule.enabled === false) return "This rule is disabled. Enable it to let its conditions produce intentions.";
  if (rule.paused) return "This rule is paused. It will not take control while paused.";
  if (rule.error) return `Evaluation could not complete: ${formatValue(rule.error)}`;
  if (rule.blocked_by?.length) return "Another rule is blocking this rule. Open the blocking rule to understand its suppression policy.";
  if (!rule.statusKnown) return "A live evaluation has not been reported for this rule yet.";
  if (["held", "lingering"].includes(rule.phase)) return `Its original situation no longer needs to be true: Keep settings are retaining the intention${rule.hold_after?.remaining_ms != null ? `, ending ${formatRemaining(rule.hold_after.remaining_ms)}` : ""}.`;
  if (rule.for_remaining_ms != null) return `The situation must remain true for longer. Activation is expected ${formatRemaining(rule.for_remaining_ms)} if it stays true.`;
  if (rule.active || rule.active_intent_count) return "This rule is active and is producing intentions. The resolved state below includes any stronger intentions and modifiers.";
  return "The situation is not currently producing an active intention. Check the condition values below or change When.";
}

function targetExplanation(projection) {
  const runtime = projection.reconciliation || {};
  if (projection.policy_denial || runtime.policy_denial) return `A target policy prevents applying this state: ${formatValue(projection.policy_denial || runtime.policy_denial)}. Review the document Target policy.`;
  if (runtime.shadow) return "This target is in shadow mode. Intentional explains the plan but does not send it to Home Assistant.";
  if (runtime.retry) return `The last service attempt failed (${runtime.retry.failures} failure${runtime.retry.failures === 1 ? "" : "s"}). Retrying ${formatRemaining(runtime.retry.remaining_ms)}. Check the device in Home Assistant if this continues.`;
  if (projection.manual_override) {
    const manual = projection.manual_override;
    if (manual.resume === "until_vacant") return `Manual control is active until ${manual.vacancy_entity} reports vacant continuously for ${manual.vacancy_for_ms / 1000}s. Manual off also waits for retained lighting demand to end. You can resume rule control below.`;
    if (manual.resume === "activation") return "Current rule contributions are dismissed until each activation ends. A fresh ordinary activation can take over without reviving the other dismissed contributions. Resume rule control below to clear all dismissals now.";
    if (manual.owner?.authority === "hold") return `An explicit hold protects the requested fields against current and future ordinary or important rules${manual.remaining_ms == null ? " until you resume" : `, expiring ${formatRemaining(manual.remaining_ms)}`}. Protected rules can still interrupt it.`;
    if (manual.resume === "until_resumed") return "Manual control is active until you resume rule control below.";
    return `A manual override is active, expiring ${formatRemaining(manual.remaining_ms)}. Wait for expiry or resume rule control below.`;
  }
  if (projection.dismissed_rule_ids?.length) return `Some current rule contributions remain manually dismissed: ${projection.dismissed_rule_ids.join(", ")}. Fresh activations can still contribute. Use the scope's Resume automation control to clear dismissals.`;
  if (runtime.pending_drift) return "The device differs from the last applied plan. Intentional is waiting to confirm whether this is a manual change.";
  if (runtime.transition_suppressed) return "A transition is in progress. Intentional is giving the device time to reach the desired state.";
  if (projection.plan_match === "match") return "Home Assistant confirms the resolved desired state.";
  if (projection.plan_match === "mismatch") return "Home Assistant currently reports a different state. Intentional will reconcile it while the intention remains active.";
  return "Alignment is not confirmed: no complete comparable state is available. Unknown does not mean aligned.";
}

function prepareLedgerRule(rule) {
  const form = parseRuleForm(rule.block || "", rule);
  const presentation = rulePresentation(rule.definition);
  return { ...rule, form, presentation };
}

function buildRuleViewModels(rules, world, states) {
  const statuses = new Map((world.authored_rules || []).map((item) => [item.rule_id || item.id, item]));
  const records = world.desired_records || [];
  const projections = world.targets || [];
  const recordsByTarget = new Map(records.map((item) => [item.target, item]));
  const projectionsByTarget = new Map(projections.map((item) => [item.target, item]));
  return rules.map((rule) => {
    if (!rule.form || !rule.presentation) rule = prepareLedgerRule(rule);
    const { form, presentation } = rule;
    const status = statuses.get(rule.id) || {};
    const targetIds = [...new Set([...(status.targets || []), ...presentation.intents.map(item => item.target), ...form.intents.map((item) => item.target).filter(Boolean)])];
    const targets = targetIds.map((id) => {
      const candidateRecord = recordsByTarget.get(id) || {};
      const record = !candidateRecord.rule_id || candidateRecord.rule_id === rule.id ? candidateRecord : {};
      const projection = projectionsByTarget.get(id) || {};
      const actual = record.actual || projection.actual || states[id]?.state;
      const desired = projection.desired || record.desired || Object.fromEntries((form.intents.find((item) => item.target === id)?.fields || []).map((field) => [field.name, field.value]));
      const requested = presentation.intents.find(item => item.target === id)?.requested;
      return { id, title: states[id]?.attributes?.friendly_name || id, desired, actual, requested, projection, aligned: projection.plan_match === "match" };
    });
    const targetProjections = targetIds.map((id) => projectionsByTarget.get(id)).filter(Boolean);
    const projectionIssue = targetProjections.some((projection) => hasProjectionIssueForRule(projection, rule.id, status));
    const statusKnown = statuses.has(rule.id);
    const phase = classifyRulePhase({ ...rule, ...status, projectionIssue, statusKnown });
    const competing = [...new Map(targetProjections.flatMap(item => item.active_intents || item.rules || []).filter(item => item.rule_id && item.rule_id !== rule.id && !item.rule_id.startsWith(`${rule.id}:`) && !["inactive", "waiting"].includes(item.state)).map(item => [item.rule_id, item])).values()];
    return { ...rule, ...status, statusKnown, form, title: rule.reason || rule.id, reason: rule.reason || status.reason || "", group: rule.group || status.group || form.group, profile: rule.profile || status.profile || form.profile, targets, targetCount: targetIds.length, competing, history: targetProjections.flatMap((item) => item.reconciliation?.recent_history || item.recent_attempts || item.attempts || []).filter((item) => !item.rule_id || item.rule_id === rule.id).slice(0, 5), section: phase.section, phaseText: phase.text };
  });
}

function repairDependencies(inspection) {
  const dependencies = new Map();
  for (const { inputs, target, rule_id, effect_targets = [] } of inspection.inspection) {
    for (const id of [...inputs, target, ...effect_targets]) {
      if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id || "")) continue;
      if (!dependencies.has(id)) dependencies.set(id, { rules: new Set(), output: false });
      const entry = dependencies.get(id);
      entry.rules.add(rule_id);
      entry.output ||= id === target;
    }
  }
  return dependencies;
}

function repairState(hass, id) {
  if (!hass?.states) return "";
  const entity = hass.states[id];
  if (!entity) return hass.entities?.[id] ? "Registered · state not visible" : "Entity not visible";
  return entity.state === "unavailable" ? "Unavailable" : "";
}

function repairCandidates(hass, id, spans, dependencies, dynamicTargets) {
  if (dynamicTargets || !Array.isArray(spans) || !spans.length) return [];
  const domain = id.split(".")[0];
  const brightness = spans.some(span => span.fields.some(field => field.startsWith("brightness")));
  return Object.entries(hass?.states || {}).filter(([candidate, state]) =>
    candidate.startsWith(`${domain}.`) && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(candidate)
    && candidate !== id && !dependencies.has(candidate)
    && ["on", "off"].includes(state.state)
    && (!brightness || state.attributes?.supported_color_modes?.some(
      mode => ["brightness", "color_temp", "hs", "xy", "rgb", "rgbw", "rgbww", "white"].includes(mode)
    ))
  ).map(([candidate]) => candidate).sort();
}

function summarizeRepairEvidence(events, target, since, until) {
  if (!Array.isArray(events)) throw new Error("Invalid decision history");
  const recent = events.slice(0, 50).filter(event => event?.target === target &&
    Number.isInteger(event.timestamp_ms) && event.timestamp_ms >= since && event.timestamp_ms <= until);
  const failures = recent.filter(event => event.kind === "service_failed").length;
  const changes = recent.filter(event => event.kind === "cause_changed");
  const providers = changes.sort((a, b) => a.timestamp_ms - b.timestamp_ms)
    .map(event => event.source === "rule" ? event.rule_id : null);
  const contention = providers.some((provider, i) => provider && providers[i + 1]
    && provider !== providers[i + 1] && provider === providers[i + 2]);
  return [
    failures ? `${failures} recorded service failure${failures === 1 ? "" : "s"}` : "",
    changes.length >= 3 ? `${changes.length} recorded control changes` : "",
    contention ? "Possible contention between Intentional rules" : "",
    ...(events.length >= 50 ? ["50-event limit reached"] : []),
  ].filter(Boolean).join(" · ") || "No recurring control changes or service failures in this sample.";
}

function inspectionRows(result, world, states) {
  const rows = [];
  const add = (type, label, text) => rows.push({ type, label, text });
  const declared = new Map();
  const authoredIds = new Map(result.inspection.map(rule => [rule.id, rule.rule_id]));
  const liveTargets = new Map((world?.authored_rules || []).map(rule => [rule.rule_id, rule.targets || []]));
  for (const rule of result.inspection) {
    if (!declared.has(rule.rule_id)) declared.set(rule.rule_id, []);
    declared.get(rule.rule_id).push(rule);
  }
  for (const [id, rules] of declared) {
    const inputs = [...new Set(rules.flatMap(rule => rule.inputs))].sort();
    const targets = [...new Set(rules.map(rule => rule.target).filter(Boolean))].sort();
    const observed = (liveTargets.get(id) || []).filter(target => !targets.includes(target));
    const outputs = [
      ...targets,
      ...(rules.some(rule => rule.dynamic_targets) ? ["dynamic targets"] : []),
      ...(observed.length ? [`runtime targets: ${observed.join(", ")}`] : []),
    ];
    const sources = [...inputs, ...(rules.some(rule => rule.dynamic_inputs) ? ["dynamic inputs"] : [])];
    const enabled = rules.some(rule => rule.enabled) ? "" : " (disabled)";
    add("dependencies", "Dependencies", `${sources.join(", ") || "No static inputs"} → ${id}${enabled} → ${outputs.join(", ") || "No durable targets"}`);
    for (const entity of new Set([...inputs, ...targets])) {
      if (states && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(entity) && !Object.hasOwn(states, entity)) {
        add("references", "State not visible", `${entity} · ${id}`);
      }
    }
    for (const rule of rules) {
      for (const { target, operation, fields } of rule.modifiers) {
        add("modifiers", "Modifier", `${id} · ${target || "dynamic targets"} · ${operation} ${fields.join(", ")}`);
      }
    }
  }
  const describeWriter = item => authoredIds.get(item.rule_id) || item.rule_id || item.authority;
  for (const target of world?.targets || []) {
    for (const field of target.fields || []) {
      if (!field.provider || !field.losing_providers?.length) continue;
      const provider = describeWriter(field.provider);
      const shadowed = field.losing_providers.map(describeWriter);
      add("observed", "Observed shadowing", `${target.target}.${field.field} · ${provider} provides the field · shadowed: ${shadowed.join(", ")}`);
    }
  }
  for (const finding of result.errors || []) add("references", "Validation error", finding.message);
  for (const warning of result.warnings || []) {
    const certainty = warning.certainty || (warning.code === "contradictory_floor_cap" ? "possible" : "advisory");
    const label = { definite: "Definite", possible: "Possible", advisory: "Warning" }[certainty];
    const detail = warning.code === "same_target_field_shadowing" ? " write overlap" : "";
    const ids = warning.rule_ids || (warning.rule_id ? [warning.rule_id] : []);
    const context = [warning.target, ...ids].filter(value => value && !warning.message.includes(value));
    add(certainty, label + detail, [warning.message, ...context].join(" · "));
  }
  return rows;
}

function buildDeviceGroups(world, rules, hass, search) {
  const { states = {}, entities = {}, devices = {}, areas = {} } = hass;
  const targets = new Map();
  const getTarget = id => {
    if (!targets.has(id)) targets.set(id, { id, rules: [], intents: [] });
    return targets.get(id);
  };
  for (const projection of world.targets || []) getTarget(projection.target).projection = projection;
  for (const record of world.desired_records || []) getTarget(record.target).record = record;
  for (const rule of rules) {
    for (const { id } of rule.targets) getTarget(id).rules.push(rule);
  }
  for (const rule of world.authored_rules || []) {
    const id = rule.rule_id || rule.id;
    for (const target of rule.targets || []) {
      const entry = getTarget(target);
      if (!entry.rules.some(item => item.id === id)) {
        entry.rules.push({ ...rule, id, phaseText: classifyRulePhase({ ...rule, statusKnown: true }).text });
      }
    }
  }
  for (const intent of world.lifecycle?.intents || []) targets.get(intent.target)?.intents.push(intent);

  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const target of targets.values()) {
    const { id, projection } = target;
    const entity = entities[id];
    const state = states[id];
    const device = devices[entity?.device_id];
    const key = entity?.device_id ? `device:${entity.device_id}` : `entity:${id}`;
    const deviceName = device?.name_by_user || device?.name;
    const areaId = entity?.area_id || device?.area_id;
    const area = areas[areaId]?.name || areaId;
    target.title = state?.attributes?.friendly_name || entity?.name || entity?.original_name || id;
    target.liveState = state;
    const phaseById = new Map((projection?.rules || []).map(rule => [rule.authored_rule_id || rule.rule_id, rule]));
    target.rules = target.rules.map(rule => ({ ...rule, targetStatus: phaseById.get(rule.id) }));
    for (const [id, phase] of phaseById) {
      if (!target.rules.some(rule => rule.id === id)) target.rules.push({ id, targetStatus: phase });
    }
    const haystack = [id, target.title, entity?.name, entity?.original_name, deviceName, device?.name, device?.model, area, areas[device?.area_id]?.name].join(" ").toLocaleLowerCase();
    if (!terms.every(term => haystack.includes(term))) continue;
    if (!groups.has(key)) {
      const deviceArea = areas[device?.area_id]?.name || device?.area_id;
      groups.set(key, { key, name: deviceName || (entity?.device_id ? "Unnamed device" : target.title), area: entity?.device_id ? deviceArea : area, targets: [] });
    }
    groups.get(key).targets.push(target);
  }
  for (const group of groups.values()) group.targets.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

function deviceIcon(entity) {
  const path = entity?.startsWith("light.") ? "M9 18h6m-5 3h4M9 15c0-3-4-3-4-7a7 7 0 0 1 14 0c0 4-4 4-4 7Z"
    : entity?.startsWith("camera.") ? "M3 6h12v12H3zM15 10l6-3v10l-6-3"
    : "M3 6h4m4 0h10M3 18h10m4 0h4M7 4h4v4H7zM13 16h4v4h-4z";
  return `<span aria-hidden="true" class="device-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></span>`;
}

function renderSourceChanges(before, after) {
  const left = before.split("\n"), right = after.split("\n");
  let start = 0, end = 0;
  while (start < left.length && left[start] === right[start]) start++;
  if (start === left.length && start === right.length) return "<p>No source changes</p>";
  while (end < Math.min(left.length, right.length) - start && left.at(-1 - end) === right.at(-1 - end)) end++;
  const block = lines => escapeHtml(lines.slice(start, lines.length - end).join("\n"));
  return `<h3>Before</h3><pre>${block(left)}</pre><h3>After</h3><pre>${block(right)}</pre>`;
}

async function optionalReviewComparison(request) {
  let timeout;
  try {
    return await Promise.race([
      request,
      new Promise(resolve => { timeout = setTimeout(resolve, 1500, null); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function compareReviewModifiers(published, candidate) {
  if (!Array.isArray(published) || !Array.isArray(candidate)) return null;
  const modifiersByRule = rules => new Map(rules.filter(rule => rule.enabled !== false).map(rule => {
    const target = formatValue(rule.target);
    return [JSON.stringify([rule.id, target]), {
      id: rule.id, target,
      values: Object.fromEntries(["cap", "floor", "offset", "multiply"].flatMap(operation =>
        Object.entries(rule[operation] || {}).map(([field, value]) => [`${operation} ${field}`, value]))),
    }];
  }));
  const current = modifiersByRule(published);
  const draft = modifiersByRule(candidate);
  const groups = [];
  for (const key of new Set([...current.keys(), ...draft.keys()])) {
    const before = current.get(key);
    const after = draft.get(key);
    const changes = [];
    for (const field of new Set([...Object.keys(before?.values || {}), ...Object.keys(after?.values || {})])) {
      const from = before?.values[field];
      const to = after?.values[field];
      if (from !== to) changes.push({field, from, to});
    }
    if (changes.length) groups.push({id: (after || before).id, target: (after || before).target, changes});
  }
  return groups;
}

function compareReviewImpact(world, preview) {
  const records = world?.desired_records ?? world?.targets;
  const baselineKnown = Array.isArray(records);
  const current = new Map((baselineKnown ? records : []).filter(item => item.desired).map(item => [item.target, item.desired]));
  const projections = new Map((world?.targets || []).map(item => [item.target, item]));
  const candidate = new Map(preview.preview.map(item => [item.target, item]));
  const targets = [];
  const drift = [];
  const history = [];
  let actualUnknown = false;
  const equal = (left, right) => left === right || (
    left != null && right != null && typeof left === "object" && typeof right === "object"
    && Array.isArray(left) === Array.isArray(right)
    && Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && equal(left[key], right[key]))
  );
  if (baselineKnown) {
    for (const target of new Set([...current.keys(), ...candidate.keys()])) {
      const row = candidate.get(target);
      const projection = projections.get(target);
      const historyDependent = projection?.manual_override || projection?.rules?.some(rule =>
        rule.active_intent_count > 0 && ["held", "lingering"].includes(rule.phase));
      const omitted = [];
      const before = current.get(target) || {};
      const after = row?.desired ?? Object.fromEntries(Object.entries(row?.changes || {}).map(([key, change]) =>
        [change.field || key, change.to]));
      const changes = [];
      const mismatches = [];
      for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const from = before[field];
        const to = after[field];
        if (!equal(from, to)) {
          const modifiers = projection?.fields?.find(item => item.field === field)?.modifiers;
          const destination = to === undefined && historyDependent ? omitted : changes;
          destination.push({field, from, to, modifiers});
        } else {
          const actual = Object.values(row?.changes || {}).find(change => change.field === field)
            || row?.changes?.[field];
          if (projections.get(target)?.plan_match === "match" || !actual?.changed) continue;
          if (actual.from == null || ["unknown", "unavailable"].includes(row?.actual?.state)
              || ["unknown", "unavailable"].includes(actual.from)) {
            actualUnknown = true;
          } else {
            mismatches.push({field, from: actual.from, to});
          }
        }
      }
      if (changes.length) targets.push({
        target, changes,
        label: !current.has(target) ? "New desired target" : !row ? "Potential withdrawal" : "Desired values changed",
      });
      if (omitted.length) history.push({target, changes: omitted});
      if (mismatches.length) drift.push({target, changes: mismatches});
    }
  }
  const effects = (preview.phases || []).flatMap(phase =>
    (phase.effects || []).map(effect => ({effect, horizon: phase.horizon_ms})));
  return {baselineKnown, targets, drift, history, effects, actualUnknown};
}

function summarizePreview(result) {
  const targets = result?.preview || result?.targets || [];
  const nowChanges = targets.filter((item) => Object.values(item.changes || {}).some((change) => change?.changed === true));
  const nowTargets = new Set(nowChanges.map((item) => item.target).filter(Boolean));
  const laterTargets = new Set();
  for (const phase of result?.phases || []) {
    if (Number(phase.horizon_ms || 0) <= 0) continue;
    for (const plan of phase.service_plans || []) {
      const target = plan.target || plan.data?.entity_id || plan.data?.target?.entity_id;
      for (const id of Array.isArray(target) ? target : [target]) if (id && !nowTargets.has(id)) laterTargets.add(id);
    }
  }
  const changing = nowChanges.length + laterTargets.size;
  const effectKeys = new Set();
  for (const effect of result?.effects || []) effectKeys.add(JSON.stringify(effect));
  for (const phase of result?.phases || []) for (const effect of phase.effects || []) effectKeys.add(JSON.stringify(effect));
  const effects = effectKeys.size;
  const withdrawalEvents = result?.withdrawals || result?.reconciliation?.withdrawals || result?.events?.filter((item) => item.type === "withdrawal");
  const withdrawals = withdrawalEvents ? withdrawalEvents.length : null;
  const errors = result?.errors || [];
  const unchanged = targets.filter((item) => item.target ? !nowTargets.has(item.target) && !laterTargets.has(item.target) : !Object.values(item.changes || {}).some((change) => change?.changed === true)).length;
  const timing = nowChanges.length && laterTargets.size ? `${nowChanges.length} now, ${laterTargets.size} later` : laterTargets.size ? `${laterTargets.size} later` : nowChanges.length ? `${nowChanges.length} now` : "";
  return { changing, nowChanging: nowChanges.length, laterChanging: laterTargets.size, unchanged, effects, withdrawals, errors, headline: errors.length ? "Review found problems" : changing ? `${changing} target${changing === 1 ? "" : "s"} would change${timing ? ` (${timing})` : ""}` : "No target changes needed" };
}

function hasProjectionIssue(projection) {
  const reconciliation = projection?.reconciliation || {};
  return projection?.plan_match === "mismatch"
    || (projection?.desired != null && (projection.plan_match !== "match" || ["unknown", "unavailable"].includes(projection.actual?.state)))
    || Boolean(projection?.policy_denial || projection?.retry || projection?.drift || projection?.manual_override || reconciliation.policy_denial || reconciliation.retry || reconciliation.drift || reconciliation.manual_override);
}

function hasProjectionIssueForRule(projection, ruleId, status) {
  if (!hasProjectionIssue(projection)) return false;
  const matching = (projection?.rules || []).filter((item) => item.rule_id === ruleId || item.rule_id?.startsWith(`${ruleId}:`));
  if (matching.length) return matching.some((item) => !["inactive", "losing"].includes(item.state));
  return Boolean(status?.active || status?.active_intent_count || ["held", "lingering"].includes(status?.phase));
}

function renderRollbackReview(snapshot) {
  const generation = snapshot.generation || "";
  const source = snapshot.contents || snapshot.snapshot || snapshot.source || "";
  return `<section class="rollback-review"><h3>Rollback review</h3><p>${escapeHtml(snapshot.reason || "Saved document")} · generation ${escapeHtml(generation.slice(0, 12))}</p><pre>${escapeHtml(source || JSON.stringify(snapshot, null, 2))}</pre><button data-action="rollback-apply">Apply this rollback</button></section>`;
}

function draftStageTransition(stage, event) {
  if (event === "edit") return "Draft";
  if (event === "validate-valid") return "Checked";
  if (event === "review") return stage === "Checked" || stage === "Reviewed" ? "Reviewed" : stage;
  if (event === "publish") return stage === "Reviewed" ? "Published" : stage;
  return stage;
}

function candidateFingerprint(contents) { let hash = 2166136261; for (const char of String(contents)) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); } return (hash >>> 0).toString(16); }
function formatValue(value) { return value && typeof value === "object" ? Object.entries(value).map(([key, item]) => `${key}: ${typeof item === "object" ? JSON.stringify(item) : item}`).join(", ") : String(value ?? "unknown"); }
function formatTimestamp(value) { if (!value) return "Previous version"; const date = new Date(value); return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString(); }
function newScenarioStep() {
  return { advance: "", time: "", reject: false, states: [], actual: [] };
}

function parseSimulationJSON(text) {
  const request = JSON.parse(text.trim() || "[]");
  if (containsNonFiniteNumber(request)) throw new Error("Non-finite numbers are unsupported.");
  if (Array.isArray(request)) return { timeline: request };
  if (!Array.isArray(request?.timeline)) throw new Error("Enter a timeline array or an object with a timeline array.");
  return request;
}

function buildSimulationScenario(steps, memberships) {
  const entityPattern = /^[a-z0-9_]+\.[a-z0-9_]+$/;
  const list = (value) => (value || "").split(",").map((item) => item.trim()).filter(Boolean);
  const timeline = steps.map((step, index) => {
    const prefix = `Step ${index + 1}`;
    const advance = Number(step.advance);
    if (step.advance === null || !/^\d*$/.test(step.advance) || !Number.isSafeInteger(advance)) {
      throw new Error(`${prefix}: enter a non-negative whole number of milliseconds.`);
    }
    const result = {};
    if (advance) result.advance_ms = advance;
    if (step.time) result.time_of_day = step.time;
    if (step.reject) result.reject_calls = true;
    const states = new Map();
    for (const row of step.states) {
      const entity = row.entity?.trim();
      const field = row.field?.trim() || "state";
      if (!entityPattern.test(entity) || !/^[a-zA-Z0-9_]+$/.test(field) || row.value === undefined || row.value === "") {
        throw new Error(`${prefix}: each condition input requires an entity ID and value.`);
      }
      const key = `${entity}.${field}`;
      if (states.has(key)) throw new Error(`${prefix}: duplicate condition input ${key}.`);
      let value = row.value;
      if (row.json) {
        try {
          value = JSON.parse(value);
        } catch {
          throw new Error(`${prefix}: invalid JSON value for ${key}.`);
        }
      }
      if (containsNonFiniteNumber(value)) throw new Error(`${prefix}: non-finite value for ${key}.`);
      states.set(key, value);
    }
    if (states.size) result.states = Object.fromEntries(states);
    const actual = new Map();
    for (const row of step.actual) {
      const entity = row.entity?.trim();
      if (!entityPattern.test(entity) || !row.value?.trim()) {
        throw new Error(`${prefix}: each Target input requires an entity ID and state.`);
      }
      if (actual.has(entity)) throw new Error(`${prefix}: duplicate Target input ${entity}.`);
      actual.set(entity, { state: row.value, ...(row.manual ? { user_id: "simulation-user" } : {}) });
    }
    if (actual.size) result.actual = Object.fromEntries(actual);
    return result;
  });
  const selectors = memberships.map((row, index) => {
    const selector = Object.fromEntries(["domain", "area", "label", "device", "entity", "purpose"]
      .map((key) => [key, row[key]?.trim()]).filter(([, value]) => value));
    const targets = list(row.targets);
    if (!Object.keys(selector).length || targets.some((target) => !entityPattern.test(target))) {
      throw new Error(`Selector ${index + 1}: enter a filter and valid Target IDs, or leave Target IDs empty for zero matches.`);
    }
    return { selector, targets };
  });
  return { timeline, ...(selectors.length ? { selectors } : {}) };
}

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

const ACTIVITY_LIMIT = 500;
const ACTIVITY_RANGES = new Map([
  ["1", "Last hour"], ["24", "Last 24 hours"], ["168", "Last 7 days"],
  ["720", "Last 30 days"], ["", "All retained activity"],
]);

const ACTIVITY_ACTIONS = new Map([
  ["cause_changed", "Primary control changed"],
  ["cause_released", "Primary control ended"],
  ["manual_override", "Manual override captured"],
  ["manual_cleared", "Manual override cleared"],
  ["service_applied", "Home Assistant accepted the service call"],
  ["service_failed", "Service call failed"],
  ["service_denied_target_policy", "Target policy blocked the service call"],
  ["service_target_policy_recovered", "Service call policy denial cleared"],
  ["withdraw_skipped_target_policy", "Target policy skipped withdrawal"],
  ["withdraw_cancelled_user_change", "A user change cancelled withdrawal"],
]);
const ACTIVITY_WITHDRAWAL_ACTIONS = new Map([
  ["service_applied", "Home Assistant accepted the withdrawal call"],
  ["service_failed", "Withdrawal call failed"],
  ["service_denied_target_policy", "Target policy blocked withdrawal"],
  ["service_target_policy_recovered", "Withdrawal policy denial cleared"],
]);
const ACTIVITY_REASONS = new Map([
  ["observe_only", "Target policy allows observation only"],
  ["field_not_allowed", "Target policy disallows a field"],
  ["automatic_state_forbidden", "Target policy disallows the automatic state"],
  ["user_authority_required", "Target policy requires user authority"],
  ["target_unavailable", "Target was unavailable"],
  ["max_retries_exhausted", "Retry limit reached"],
]);

function renderActivityEvent(event) {
  const withdrawal = event.withdraw === true;
  const action = (withdrawal ? ACTIVITY_WITHDRAWAL_ACTIONS.get(event.kind) : null)
    || ACTIVITY_ACTIONS.get(event.kind) || "Unrecognized activity";
  const reason = event.kind === "service_target_policy_recovered"
    ? null : ACTIVITY_REASONS.get(event.policy_code);
  const source = event.source === "manual" ? "Manual control"
    : event.source === "rule" && event.rule_id ? `Rule ${event.rule_id}` : null;
  const cause = event.kind === "manual_override" || event.kind === "manual_cleared" ? ""
    : source ? `${withdrawal || event.kind === "cause_released" ? "Previous" : "Recorded"} primary cause · ${source}`
      : "Primary cause unknown";
  return `<li><strong>${escapeHtml(action)}</strong> ·
    <span>${escapeHtml(event.target)}</span> · <span>${escapeHtml(formatMsTimestamp(event.timestamp_ms))}</span>
    ${cause || reason ? `<div class="muted">${escapeHtml([cause, reason].filter(Boolean).join(" · "))}</div>` : ""}</li>`;
}

function formatMsTimestamp(value) {
  if (value == null) return "Unavailable";
  const date = new Date(Number(value));
  return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString();
}

function sortAlerts(alerts) {
  const severityRank = { critical: 0, warning: 1, info: 2 };
  const attentionRank = (alert) => {
    const suppressed = Array.isArray(alert?.suppression) && alert.suppression.length > 0;
    if (alert?.state === "firing" && !alert?.acknowledged && alert?.evaluation_status !== "stale" && !suppressed) return 0;
    if (alert?.state === "pending") return 1;
    if (alert?.state === "firing" && alert?.evaluation_status === "stale") return 2;
    if (suppressed) return 3;
    if (alert?.state === "firing" && alert?.acknowledged) return 4;
    if (alert?.state === "resolved") return 5;
    if (alert?.state === "inactive") return 6;
    return 7;
  };
  return [...(alerts || [])].sort((left, right) => {
    const ranked = attentionRank(left) - attentionRank(right)
      || (severityRank[left?.severity] ?? 3) - (severityRank[right?.severity] ?? 3)
      || Number(left?.active_at_ms ?? Number.MAX_SAFE_INTEGER) - Number(right?.active_at_ms ?? Number.MAX_SAFE_INTEGER);
    if (ranked) return ranked;
    for (const key of ["rule_id", "name", "instance_id", "summary", "evaluation_status"]) {
      const a = String(left?.[key] ?? "");
      const b = String(right?.[key] ?? "");
      if (a < b) return -1;
      if (a > b) return 1;
    }
    return 0;
  });
}

function renderPolicyPreview(preview) {
  if (!preview) return `<div class="muted">Run Review synthetic preview after the candidate is checked.</div>`;
  if (preview.valid === false || preview.errors?.length) return `<div class="error-box" role="alert">${(preview.errors || ["Policy simulation failed"]).map(escapeHtml).join("<br>")}</div>`;
  const alerts = preview.alerts || [];
  const generation = preview.candidate_generation ? `<p>Candidate generation ${escapeHtml(preview.candidate_generation)}</p>` : "";
  const generalWarnings = (preview.warnings || []).map((warning) => `<li>${escapeHtml(formatValue(warning))}</li>`).join("");
  if (!alerts.length) return `<div class="ok">Preview is valid. No current or synthetic Alerts were supplied.</div>${generation}${generalWarnings ? `<h3>Warnings</h3><ul class="attention">${generalWarnings}</ul>` : ""}`;
  return `${generation}${generalWarnings ? `<h3>Warnings</h3><ul class="attention">${generalWarnings}</ul>` : ""}<div class="policy-results">${alerts.map((item, index) => {
    const labels = Object.entries(item.labels || {}).map(([key, value]) => `<span><strong>${escapeHtml(key)}</strong>=${escapeHtml(value)}</span>`).join("");
    const routes = (item.routes || []).map((route) => `<div class="policy-route"><strong>${escapeHtml(route.route_id || "route")} &rarr; ${escapeHtml(route.receiver || "no receiver")}</strong><span>Group keys: ${escapeHtml((route.group_by || []).join(", ") || "none")}</span><span>Group key: ${escapeHtml(formatValue(route.group_key ?? "none"))}</span>${route.suppression ? `<span class="attention">Suppression: ${escapeHtml(formatValue(route.suppression))}</span>` : `<span>Suppression: none</span>`}</div>`).join("") || `<div class="muted">No routes matched.</div>`;
    const fanout = (item.fanout || []).map((entry) => `<li><strong>${escapeHtml(entry.receiver || "receiver")}</strong> via ${escapeHtml(formatValue(entry.destination || "unknown destination"))}</li>`).join("") || `<li>No Receiver destinations.</li>`;
    const warnings = (item.warnings || []).map((warning) => `<li>${escapeHtml(formatValue(warning))}</li>`).join("");
    return `<article class="policy-result"><h3>${item.source === "current" ? "Current" : "Synthetic"} Alert ${index + 1}</h3><div class="policy-labels">${labels || `<span>No labels</span>`}</div><h3>Routes</h3>${routes}<h3>Fanout</h3><ul>${fanout}</ul><h3>Warnings</h3>${warnings ? `<ul class="attention">${warnings}</ul>` : `<p>None</p>`}</article>`;
  }).join("")}</div>`;
}

function domKey(node) {
  if (node.nodeType !== 1) return null;
  if (node.dataset.key) return `key:${node.dataset.key}`;
  if (node.id) return `id:${node.id}`;
  if (node.dataset.ruleId) return `rule:${node.dataset.ruleId}`;
  if (node.dataset.liveRegion) return `region:${node.dataset.liveRegion}`;
  if (node.dataset.action) return `action:${node.dataset.action}:${node.dataset.workspace || node.dataset.target || node.dataset.entityId || node.dataset.section || node.dataset.index || ""}`;
  return null;
}

function reconcileDom(current, next) {
  if (!current || !next) return;
  if (current.nodeType === 3 || current.nodeType === 8) {
    if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
    return;
  }
  if (current.nodeType === 1) {
    // Respect manual disclosure choices across live updates until the filter context changes.
    const disclosure = current.tagName === "DETAILS";
    if (disclosure && next.hasAttribute("data-expanded") && current.dataset.expanded !== next.dataset.expanded) current.open = next.open;
    for (const attr of [...current.attributes]) {
      if (!next.hasAttribute(attr.name) && !(current.tagName === "DETAILS" && attr.name === "open")) current.removeAttribute(attr.name);
    }
    for (const attr of next.attributes) {
      if (disclosure && attr.name === "open") continue;
      if (current.getAttribute(attr.name) !== attr.value) current.setAttribute(attr.name, attr.value);
    }
    if (["INPUT", "TEXTAREA"].includes(current.tagName)) {
      if (current.hasAttribute("data-scenario-field") && current.type === "checkbox") current.checked = next.checked;
      if (current.getRootNode().activeElement !== current && current.value !== next.value) current.value = next.value;
      return;
    }
  }
  const previous = [...current.childNodes], used = new Set();
  [...next.childNodes].forEach((child, index) => {
    const key = domKey(child);
    let retained = previous.find(node => !used.has(node) && node.nodeType === child.nodeType && node.nodeName === child.nodeName && domKey(node) === key);
    if (!retained) retained = child.cloneNode(true);
    used.add(retained);
    if (current.childNodes[index] !== retained) current.insertBefore(retained, current.childNodes[index] || null);
    reconcileDom(retained, child);
  });
  for (const node of previous) if (!used.has(node)) node.remove();
  if (current.nodeType === 1 && current.tagName === "SELECT" && current.getRootNode().activeElement !== current && current.value !== next.value) current.value = next.value;
}

function captureViewState(root) {
  const active = root?.activeElement;
  const key = active?.dataset?.focusKey || active?.getAttribute?.("name") || active?.id;
  const path = key ? `[data-focus-key="${selectorEscape(key)}"], [name="${selectorEscape(key)}"], #${selectorEscape(key)}` : active?.dataset?.action ? `[data-action="${selectorEscape(active.dataset.action)}"]` : active?.classList?.contains("yaml-editor") ? ".yaml-editor" : "";
  const ancestors = [];
  for (let node = root?.host; node; node = node.parentElement || node.getRootNode?.()?.host) {
    ancestors.push({ node, top: node.scrollTop, left: node.scrollLeft });
  }
  const page = root?.host?.ownerDocument?.scrollingElement;
  if (page && !ancestors.some(item => item.node === page)) ancestors.push({ node: page, top: page.scrollTop, left: page.scrollLeft });
  return { path, start: active?.selectionStart, end: active?.selectionEnd, direction: active?.selectionDirection, scrollTop: active?.scrollTop, scrollLeft: active?.scrollLeft, height: active?.style?.height, ancestors, pageScroll: root?.querySelector("main")?.scrollTop || 0 };
}
function restoreViewState(root, state) {
  if (!state) return;
  const active = state.path && root.querySelector(state.path);
  if (active) {
    if (active !== root.activeElement) active.focus({ preventScroll: true });
    if (state.height && active.style) active.style.height = state.height;
    if (state.start != null && active.setSelectionRange) active.setSelectionRange(state.start, state.end, state.direction);
    active.scrollTop = state.scrollTop || 0;
    active.scrollLeft = state.scrollLeft || 0;
  }
  const main = root.querySelector("main");
  if (main) main.scrollTop = state.pageScroll || 0;
  for (const {node, top, left} of state.ancestors || []) { node.scrollTop = top; node.scrollLeft = left; }
}
function selectorEscape(value) { return globalThis.CSS?.escape ? globalThis.CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&"); }

const styles = `
  :host { display: block; overflow-anchor: none; color: var(--primary-text-color); background: var(--primary-background-color); }
  *, *::before, *::after { box-sizing: border-box; }
  main { padding: 24px; min-height: 100%; line-height: 1.45; overflow-wrap: anywhere; --ink-accent: color-mix(in srgb, var(--primary-color) 65%, var(--primary-text-color)); }
  header, .workspace-tabs { max-width: 920px; margin-inline: auto; }
  button, input, select, textarea { max-width: 100%; min-height: 44px; scroll-margin-block: 12px 90px; }
  button:not(:disabled):hover, summary:hover { filter: brightness(.9); }
  h1:focus, h2:focus { outline: none; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 6px; flex-wrap: wrap; }
  h1, h2, h3 { margin: 0; font-weight: 600; }
  h1 { font-size: 28px; } h2 { font-size: 18px; } h3 { font-size: 16px; }
  p { color: var(--secondary-text-color); margin: 6px 0 0; }
  code { background: var(--secondary-background-color); border-radius: 5px; padding: 1px 5px; }
  button, select, input, textarea { font: inherit; }
  button { border: 0; border-radius: 10px; padding: 10px 14px; min-height: 44px; background: var(--primary-color); color: var(--text-primary-color); cursor: pointer; }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, summary:focus-visible { outline: 3px solid var(--primary-color); outline-offset: 2px; }
  button:disabled { opacity: .45; cursor: default; }
  button.secondary { background: var(--secondary-background-color); color: var(--primary-text-color); }
  button.small { padding: 6px 10px; font-size: 13px; }
  button.icon { min-width: 38px; padding: 8px 10px; font-size: 18px; }
  .actions, .mode-switch { display: flex; gap: 8px; flex-wrap: wrap; }
  .workspace-tabs { display: flex; gap: 6px; margin: 0 auto 16px; border-bottom: 1px solid var(--divider-color); overflow-x: auto; }
  .workspace-tabs button { flex: 0 0 auto; border-radius: 10px 10px 0 0; background: transparent; color: var(--secondary-text-color); }
  .workspace-tabs button.selected { color: var(--ink-accent); box-shadow: inset 0 -3px var(--primary-color); }
  .two-pane { display: grid; grid-template-columns: minmax(260px, 340px) minmax(0, 1fr); gap: 16px; align-items: start; }
  .narrow .two-pane { grid-template-columns: 1fr; }
  .card { background: var(--card-background-color); border-radius: 16px; border: 1px solid var(--divider-color); padding: 16px; }
  .card-header, .section-title, .hero-row, .subcard-head, .history-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .editor-stack { display: flex; flex-direction: column; gap: 12px; }
  .rule { text-align: left; background: var(--secondary-background-color); color: var(--primary-text-color); display: flex; flex-direction: column; gap: 3px; }
  .rule.selected { outline: 2px solid var(--primary-color); background: color-mix(in srgb, var(--primary-color) 12%, var(--secondary-background-color)); }
  .rule-title { font-weight: 600; } .rule-meta, .rule-reason, .muted, .empty, small { color: var(--secondary-text-color); font-size: 13px; }
  .eyebrow { color: var(--primary-color); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }
  .form-card { display: flex; flex-direction: column; gap: 14px; }
  .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; } .form-grid.single { grid-template-columns: 1fr; }
  .field, .row label, .target-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .field span, .row span, .target-field span { font-size: 12px; color: var(--secondary-text-color); font-weight: 600; }
  input, select, textarea { box-sizing: border-box; width: 100%; border: 1px solid var(--divider-color); border-radius: 10px; padding: 9px 10px; background: var(--primary-background-color); color: var(--primary-text-color); }
  textarea.yaml-editor { min-height: 70vh; resize: vertical; font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .small-textarea { min-height: 76px; resize: vertical; } .mono, pre { font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .rows { display: flex; flex-direction: column; gap: 8px; } .rows.compact { margin: 12px 0; }
  .row { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) auto; gap: 8px; align-items: end; }
  .subcard { border: 1px solid var(--divider-color); border-radius: 14px; padding: 12px; background: color-mix(in srgb, var(--secondary-background-color) 50%, transparent); margin-bottom: 10px; }
  .target-field { flex: 1; } .advanced { margin-top: 10px; } .advanced summary { cursor: pointer; color: var(--primary-color); }
  pre { max-height: 280px; overflow: auto; background: var(--secondary-background-color); border-radius: 12px; padding: 12px; }
  .banner, .error-box { background: color-mix(in srgb, var(--error-color, #c62828) 14%, var(--card-background-color)); color: var(--primary-text-color); border-radius: 12px; padding: 12px; }
  .ok { background: color-mix(in srgb, var(--success-color, #43a047) 18%, transparent); border-radius: 12px; padding: 12px; }
  .warning-box { background: color-mix(in srgb, var(--warning-color, #ffa000) 18%, transparent); border-radius: 12px; padding: 12px; }
  .warning-box p { margin: 8px 0 0; color: var(--primary-text-color); }
  .history-item { padding: 10px 0; border-bottom: 1px solid var(--divider-color); }
  .history-item span { display: block; color: var(--secondary-text-color); font-size: 12px; }
  .empty-state { min-height: 320px; display: grid; place-content: center; text-align: center; }
  .device-entry { margin-bottom: 12px; }
  .activity-filters { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
  .activity-filters label { display: grid; gap: 4px; max-width: 100%; }
  .activity-filters input, .activity-filters select { max-width: 100%; }
  .activity-events { padding-inline-start: 1.5rem; overflow-wrap: anywhere; }
  .activity-events li { margin-block: 8px; }
  .device-explorer > h1 { margin-block: 12px; }
  .device-explorer > label { display: block; font-weight: 600; }
  .device-explorer > input { width: min(100%, 32rem); margin-block: 4px 12px; }
  .device-group { margin-block: 10px; }
  .device-target { border-top: 1px solid var(--divider-color); padding-block: 8px; }
  .device-target > summary { cursor: pointer; min-height: 44px; align-content: center; }
  .device-target > summary span { display: inline-block; margin-inline-start: 4px; }
  .device-target > h3 { margin-top: 12px; }
  .rule-inspection li { margin-block: 0.45rem; overflow-wrap: anywhere; }
  .rule-inspection ul { padding-inline-start: 1.4rem; }
  .rule-inspection .actions { flex-wrap: wrap; }
  .rule-inspection input { max-width: 100%; }
  .overview { max-width: 920px; margin: auto; } .ledger-head { padding: 12px 16px; border-radius: 10px; margin-bottom: 18px; background: var(--card-background-color); }
  .loading-placeholder { padding: 24px; border-radius: 12px; margin-bottom: 18px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .workspace { max-width: 1000px; margin: auto; display: flex; flex-direction: column; gap: 14px; }
  .alert-ledger { display: flex; flex-direction: column; gap: 10px; }
  .alert-row { background: var(--card-background-color); border-radius: 14px; border: 1px solid var(--divider-color); padding: 16px; }
  .alert-row.firing { border-color: var(--error-color); } .alert-row.pending { border-color: var(--warning-color, #ffa000); }
  .alert-row.stale { outline: 2px dashed var(--warning-color, #ffa000); outline-offset: -2px; }
  .alert-row-head, .alert-badges, .alert-meta, .policy-labels { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .alert-badges, .alert-meta, .policy-labels { justify-content: flex-start; }
  .alert-meta { margin-top: 12px; color: var(--secondary-text-color); font-size: 13px; }
  .state-badge, .stale-badge, .stage-badge { border-radius: 999px; padding: 5px 9px; background: var(--secondary-background-color); font-size: 12px; font-weight: 700; }
  .stale-badge { background: color-mix(in srgb, var(--warning-color, #ffa000) 25%, transparent); }
  .link-button { min-height: 0; padding: 0; border-radius: 0; background: transparent; color: var(--primary-color); text-decoration: underline; }
  .policy-workspace { padding-bottom: 70px; } .policy-layout { grid-template-columns: minmax(300px, 1fr) minmax(320px, 1fr); }
  .policy-yaml { min-height: 62vh; } .synthetic-alerts { min-height: 120px; }
  .policy-results, .policy-result { display: flex; flex-direction: column; gap: 12px; } .policy-result { padding-top: 14px; border-top: 1px solid var(--divider-color); }
  .policy-route { display: flex; flex-direction: column; gap: 4px; padding: 10px; border-radius: 10px; background: var(--secondary-background-color); font-size: 13px; }
  .alert-detail { max-width: 860px; } .sticky-top.visible { display: flex; align-items: center; gap: 10px; }
  .detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
  .detail-values { margin: 10px 0 0; } .detail-values div { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; } .detail-values dt { color: var(--secondary-text-color); } .detail-values dd { margin: 0; text-align: right; }
  .audit-list { margin: 10px 0 0; padding-left: 22px; } .audit-list li { padding: 5px 0; } .audit-list span { display: block; color: var(--secondary-text-color); font-size: 12px; }
  .scenario fieldset { min-inline-size: 0; margin: 8px 0; border: 1px solid var(--divider-color); border-radius: 6px; }
  .scenario-row { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
  .scenario-row .field { flex: 1 1 130px; min-width: 0; margin: 0; }
  .scenario-row input[type="checkbox"] { width: 20px; margin: 0; }
  .scenario-group { margin: 8px 0; }
  .scenario-table { overflow-x: auto; }
  .scenario-table th, .scenario-table td { text-align: left; vertical-align: top; padding: 6px; overflow-wrap: anywhere; }
  .simulation-results > section { padding: 12px 0; border-top: 1px solid var(--divider-color); }
  .ledger { display: grid; gap: 8px; }
  .ledger-section { background: var(--card-background-color); padding-inline: 16px; border: 1px solid var(--divider-color); border-radius: 12px; min-width: 0; }
  .ledger-section .rule { width: 100%; padding: 10px 0; gap: 2px; background: transparent; border-radius: 0; }
  .ledger-section .rule + .rule, .ledger-section summary + .rule { border-top: 1px solid var(--divider-color); }
  .ledger-section .rule:hover, .ledger-section .rule.selected { background: var(--secondary-background-color); }
  .ledger-section summary { color: var(--primary-text-color); }
  .ledger-section summary span { margin-left: 10px; font-size: .9rem; color: var(--secondary-text-color); }
  .rule-reason { font-size: .95rem; }
  @media (min-width: 760px) {
    .ledger-section .rule { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: baseline; padding-block: 14px; }
    .ledger-section .rule-reason { text-align: end; }
  }
  .rule-filters { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px; }
  .rule-filters label { flex: 1; min-width: min(182px, 100%); font-size: .875rem; color: var(--secondary-text-color); }
  .rule-filters input, .rule-filters select { display: block; font-size: 1rem; margin-top: 4px; }
  .rule-filter-details { padding-top: 22px; }
  .rule-filter-details[open] { flex: 1 1 100%; padding-top: 0; }
  .rule-filter-details[open] label { display: inline-block; width: min(100%, 300px); margin: 0 8px 8px 0; }
  .create { margin-top: 16px; }
  .evidence-list { list-style: none; padding: 0; } .evidence-list li { padding: 10px 0; } .evidence-list span { display: block; color: var(--secondary-text-color); margin-top: 4px; }
  [data-edit-section] { scroll-margin-top: 16px; } .detail-values dd { overflow-wrap: anywhere; }
  .entity-picker { position: relative; display: flex; flex-direction: column; min-width: 0; gap: 5px; }
  .entity-picker-label { font-size: .9rem; color: var(--secondary-text-color); font-weight: 600; }
  .entity-picker-entry { display: flex; align-items: stretch; gap: 4px; }
  .entity-picker-entry input { min-width: 0; }
  .entity-picker-trigger { display: grid; place-items: center; flex: 0 0 44px; padding: 0; }
  .entity-picker-popup { position: absolute; inset-block-start: calc(100% + 4px); inset-inline-start: 0; z-index: 4;
    width: max(100%, 16rem); max-width: calc(100vw - 64px); padding: 8px; border: 1px solid var(--divider-color);
    border-radius: 12px; background: var(--card-background-color); box-shadow: 0 8px 20px #0003; }
  .entity-picker-popup.above { inset-block-start: auto; inset-block-end: calc(100% + 4px); }
  .entity-picker-popup [role="listbox"] { max-height: min(230px, 30vh, var(--entity-list-height, 230px)); overflow: auto;
    overscroll-behavior: contain; margin-top: 4px; }
  .entity-picker-popup [role="option"] { display: flex; flex-direction: column; justify-content: center; min-height: 44px;
    padding: 5px 8px; border-radius: 6px; cursor: pointer; }
  .entity-picker-popup [role="option"]:hover, .entity-picker-popup [aria-selected="true"] { background: var(--secondary-background-color); }
  .entity-picker-status { padding: 4px 8px 0; color: var(--secondary-text-color); font-size: .85rem; }
  .draft-notice { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; max-width: 680px; margin: 0 auto 12px; }
  .rule-detail, .draft, .review { margin: 3vh auto; max-width: 680px; }
  .rule-detail, .review, [data-editor-region] > .card { padding: 18px 30px 28px; }
  .rule-detail-heading, .review h1 { margin: 12px 0 20px; }
  .rule-detail-heading h1 { min-width: 0; }
  .rule-detail-heading, .editor-heading { display: flex; align-items: center; gap: 14px; }
  .editor-heading { font-size: 1.5rem; margin-bottom: 6px; }
  .device-icon { display: inline-flex; flex: none; align-items: center; justify-content: center; background: color-mix(in srgb, var(--primary-color) 12%, var(--card-background-color)); color: var(--ink-accent); padding: 11px; border-radius: 50%; }
  .device-icon svg { width: 26px; height: 26px; }
  .edit-back { display: flex; }
  .edit-back button, .detail button.back, .review button.back { display: inline-flex; align-items: center; gap: 10px; margin-left: -10px; padding: 8px 10px; background: transparent; color: var(--ink-accent); font-weight: 600; }
  .edit-back button::before, .back::before { content: ""; width: 9px; height: 9px; border-bottom: 2px solid; border-left: 2px solid; transform: rotate(45deg); }
  .rule-status { font-weight: 600; font-size: 1.125rem; margin: 12px 0; padding: 14px; border-radius: 10px; color: var(--primary-text-color); background: var(--secondary-background-color); }
  .rule-status[data-tone="attention"]::before { content: "!"; display: inline-block; margin-right: 10px; text-align: center; width: 1.15em; line-height: 1.15; border: 2px solid currentColor; border-radius: 50%; }
  .rule-status[data-tone="attention"], .ledger-head.needs-attention { background: color-mix(in srgb, var(--warning-color, #ffa000) 16%, var(--card-background-color)); }
  .rule-status[data-tone="ok"] { background: color-mix(in srgb, var(--success-color, #43a047) 15%, var(--card-background-color)); }
  .rule-detail-section, .consequences, .consequences section, .rule-target { margin: 20px 0 12px; }
  .rule-target { border-bottom: 1px solid var(--divider-color); padding-bottom: 8px; }
  .detail-values { font-variant-numeric: tabular-nums; }
  .detail-values > div { flex-wrap: wrap; align-items: baseline; padding-block: 12px; border-bottom: 1px solid var(--divider-color); gap: 4px 12px; }
  .detail-values dd { font-weight: 500; text-align: start; }
  .detail-actions, .rule-detail-actions { display: flex; justify-content: flex-end; margin-top: 20px; }
  .rule-detail .link-button { min-height: 44px; color: var(--ink-accent); }
  .editor-control { margin: 4px 0; }
  .editor-control > span { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .editor-control small { font-size: .9rem; font-weight: 400; }
  .editor-range-head { font-weight: 600; }
  .editor-range-head { display: flex; justify-content: space-between; gap: 8px; }
  .editor-range output { color: var(--ink-accent); font-variant-numeric: tabular-nums; }
  .editor-range input { accent-color: var(--ink-accent); padding: 0; margin: 0; cursor: pointer; }
  .editor-disclosure { margin-top: 0; }
  .editor-disclosure > .editor-stack { gap: 24px; padding-block: 12px; }
  .inspector { display: block; padding: 6px 20px; }
  .inspector h2 { margin: 20px 0 8px; }
  .publish-bar { position: sticky; bottom: 0; z-index: 3; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); display: flex; justify-content: flex-end; align-items: center; gap: 8px; background: var(--card-background-color); border-top: 1px solid var(--divider-color); }
  summary { display: list-item; padding: 11px 0; min-height: 44px; cursor: pointer; font-weight: 600; color: var(--ink-accent); }
  .inspector summary, .advanced summary { color: var(--ink-accent); }
  .about { max-width: 920px; margin: auto; }
  .about summary { color: var(--secondary-text-color); font-weight: 400; }
  .sr-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .sticky-top { display: none; }
  .form-grid > *, .row > *, .section-title > *, .subcard-head > *, .history-item > * { min-width: 0; }
  .section-title, .subcard-head, .history-item { flex-wrap: wrap; }
  .editor-stack .subcard { padding: 12px 0; border: 0; border-radius: 0; border-top: 1px solid var(--divider-color); background: transparent; }
  .field span, .row span, .target-field span { font-size: .9rem; }
  .editor-control > span { color: var(--primary-text-color); font-size: 1rem; }
  .narrow .row, .narrow .form-grid { grid-template-columns: minmax(0, 1fr); }
  .target-settings { gap: 8px; }
  .target-settings > .section-title { flex-direction: row; align-items: center; }
  .target-group-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 8px; align-items: center; }
  .target-group-toggle { display: flex; align-items: center; gap: 10px; text-align: start; padding-inline: 12px; }
  .target-group-toggle::before { content: ""; flex: none; width: 7px; height: 7px; border-right: 2px solid; border-top: 2px solid; transform: rotate(45deg); }
  .target-group-toggle[aria-expanded="true"]::before { transform: rotate(135deg); }
  .target-group-option { display: flex; align-items: center; gap: 8px; }
  .target-group-option > span { flex: none; color: var(--secondary-text-color); font-size: .875rem; }
  .target-group-option > input { min-width: 0; }
  .target-group-members { padding: 8px 0 0 12px; }
  @media (max-width: 700px) {
    main { padding: 10px; }
    .two-pane, .form-grid, .row, .detail-grid { grid-template-columns: minmax(0, 1fr); }
    .card-header, .section-title, .alert-row-head { flex-direction: column; align-items: stretch; }
    .rule-detail, .draft, .review { margin: 0 auto; }
    .rule-detail, .review, [data-editor-region] > .card { padding: 12px 18px 22px; }
    .publish-bar button, .rule-detail-actions button, .detail-actions button { flex: 1; }
    .policy-workspace .publish-bar { flex-wrap: wrap; }
    .policy-workspace .publish-bar span { display: none; }
    .workspace-tabs button { padding-inline: 10px; }
    .inspector { padding-inline: 18px; }
    .device-icon { padding: 9px; }
  }
`;

customElements.define("intentional-panel", IntentionalPanel);
