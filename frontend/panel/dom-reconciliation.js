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
    // Recipe entity options are populated only while the disclosure is open.
    if (current.hasAttribute("data-recipe-entity")) return;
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
