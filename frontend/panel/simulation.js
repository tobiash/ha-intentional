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
