globalThis.CapillaryDockablePanels = function CapillaryDockablePanels(host, options) {
  "use strict";
  const { label = "Workspace", panels, layout, onChange } = options;
  const events = new AbortController();
  const { signal } = events;
  const panelIds = new Set();
  const entries = new Map();
  const initial = { start: [], end: [] };
  for (const [i, panel] of panels.entries()) {
    if (!panel.id || panelIds.has(panel.id)) throw new Error("Each panel needs a unique ID.");
    panelIds.add(panel.id);
    const side = panel.dock ?? (i % 2 ? "end" : "start");
    if (!Object.hasOwn(initial, side)) throw new RangeError("Unknown dock.");
    initial[side].push(panel.id);
  }
  function copy({ start, end }) {
    if (!Array.isArray(start) || !Array.isArray(end)) throw new TypeError("Expected two dock arrays.");
    const ids = [...start, ...end];
    if (ids.length !== panelIds.size || new Set(ids).size !== panelIds.size || ids.some(id => !panelIds.has(id))) {
      throw new Error("The layout must include every panel exactly once.");
    }
    return { start: [...start], end: [...end] };
  }
  let current = copy(layout ?? initial), dragging;
  function element(tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function button(text, name, run) {
    const node = element("button", text);
    node.type = "button";
    node.title = name;
    node.setAttribute("aria-label", name);
    node.addEventListener("click", run, { signal });
    return node;
  }
  const root = element("div");
  root.className = "cui-dockable-panels";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const bar = element("div");
  bar.className = "cui-dock-bar";
  const reset = button("Reset layout", "Reset layout", () => restore());
  reset.className = "cui-button";
  bar.append(element("strong", label), reset);
  const board = element("div");
  board.className = "cui-dock-board";
  const status = element("span");
  status.className = "cui-sr-only";
  status.setAttribute("role", "status");
  root.append(bar, board, status);

  const docks = { start: element("div"), end: element("div") };
  function clearDrop() {
    for (const dock of Object.values(docks)) {
      dock.removeAttribute("data-drop");
      for (const row of dock.children) row.removeAttribute("data-drop");
    }
  }
  for (const [side, dock] of Object.entries(docks)) {
    dock.className = "cui-dock";
    board.append(dock);
    dock.setAttribute("role", "group");
    dock.setAttribute("aria-label", side === "start" ? "First dock" : "Second dock");
    function target(y) {
      return [...dock.children].find(row => {
        const box = row.getBoundingClientRect();
        return y < box.top + box.height / 2;
      });
    }
    dock.addEventListener("dragover", e => {
      if (!dragging) return;
      e.preventDefault();
      clearDrop();
      (target(e.clientY) ?? dock).dataset.drop = "true";
    }, { signal });
    dock.addEventListener("dragleave", e => {
      if (!dock.contains(e.relatedTarget)) clearDrop();
    }, { signal });
    dock.addEventListener("drop", e => {
      if (!dragging) return;
      e.preventDefault();
      const before = target(e.clientY);
      const id = dragging;
      dragging = undefined;
      clearDrop();
      const ids = current[side].filter(other => other !== id);
      if (before === entries.get(id).row) return;
      move(id, side, before ? ids.findIndex(key => entries.get(key).row === before) : ids.length);
    }, { signal });
  }

  for (const { id, label, content } of panels) {
    const row = element("div"), head = element("div"), title = element("strong", label);
    row.className = "cui-dock-panel";
    head.className = "cui-dock-head";
    title.draggable = true;
    title.title = "Drag to rearrange " + label;
    title.addEventListener("dragstart", e => {
      dragging = id;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-capillary-panel", "move");
    }, { signal });
    title.addEventListener("dragend", () => { dragging = undefined; clearDrop(); }, { signal });
    const side = () => current.start.includes(id) ? "start" : "end";
    const step = delta => move(id, side(), current[side()].indexOf(id) + delta);
    const up = button("↑", "Move " + label + " up", () => step(-1));
    const down = button("↓", "Move " + label + " down", () => step(1));
    const swap = button("⇄", "Move " + label + " to other dock", () => move(id, side() === "start" ? "end" : "start"));
    head.append(title, up, down, swap);
    const body = element("div");
    body.className = "cui-dock-body";
    body.append(content);
    row.append(head, body);
    entries.set(id, { label, row, up, down, swap });
  }

  function draw() {
    const focus = document.activeElement;
    for (const [side, dock] of Object.entries(docks)) {
      current[side].forEach((id, i) => {
        const { row, up, down, swap } = entries.get(id);
        if (dock.children[i] !== row) dock.insertBefore(row, dock.children[i] ?? null);
        up.disabled = i === 0;
        down.disabled = i === current[side].length - 1;
        if ((focus === up && up.disabled) || (focus === down && down.disabled)) swap.focus();
      });
    }
    if (root.contains(focus) && !focus.disabled && focus !== document.activeElement) focus.focus();
  }
  function restore(next = initial) {
    if (signal.aborted) return;
    current = copy(next);
    draw();
    status.textContent = "Layout restored";
    onChange?.(copy(current));
  }
  function move(id, side, index) {
    if (signal.aborted || !entries.has(id) || !Object.hasOwn(docks, side)) return false;
    const next = copy(current);
    for (const key of Object.keys(docks)) next[key] = next[key].filter(keyId => keyId !== id);
    const position = index ?? next[side].length;
    if (!Number.isInteger(position) || position < 0 || position > next[side].length) return false;
    next[side].splice(position, 0, id);
    current = next;
    draw();
    status.textContent = entries.get(id).label + " moved to " + (side === "start" ? "first" : "second") +
      " dock, position " + (position + 1);
    onChange?.(copy(current));
    return true;
  }
  draw();
  host.replaceChildren(root);
  return {
    get layout() { return copy(current); },
    move, restore,
    destroy() {
      events.abort();
      root.remove();
      entries.clear();
      for (const dock of Object.values(docks)) dock.replaceChildren();
    }
  };
};
