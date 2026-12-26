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
