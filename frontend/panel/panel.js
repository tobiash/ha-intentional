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

// @include editor-methods.js

// @include entity-picker-methods.js

// @include overview-methods.js

// @include inspection-methods.js

// @include detail-methods.js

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

// @include editor-render-methods.js

// @include draft-render-methods.js

// @include workspace-render-methods.js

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
    if (action === "new-rule" && this._document && !this._documentLoading && !this._loadError && this._newRule()) {
      this.shadowRoot.querySelector('[data-focus-key="recipe-summary"]')?.focus();
    }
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
      if (this._screen === "overview" && this._selectedRuleId === "__new__") {
        this.shadowRoot?.querySelector('[data-action="new-rule"]')?.focus();
      }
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

// @include serialization.js

// @include form-rendering.js

// @include yaml-scalars.js

function nearestIndex(target, key) {
  const node = target.closest(`[data-${kebab(key)}]`);
  return node ? Number(node.dataset[key]) : -1;
}

function kebab(value) { return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`); }
function capitalize(value) { return value.charAt(0).toUpperCase() + value.slice(1); }
function escapeRegExp(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function escapeHtml(value) { return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;"); }

// @include rule-presentation.js

// @include inspection.js

// @include device-groups.js

// @include draft-review.js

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
// @include simulation.js

// @include simulation-rendering.js

// @include alert-activity-rendering.js

// @include dom-reconciliation.js

// @include styles.js

customElements.define("intentional-panel", IntentionalPanel);
