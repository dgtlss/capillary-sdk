(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryAccordion = function CapillaryAccordion(host, options) {
    const { items, expanded = [], multiple = false, onChange } = options;
    if (!items.length || new Set(items.map(item => item.id)).size !== items.length || items.some(item => !item.id)) {
      throw new Error("An accordion needs items with unique IDs.");
    }
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-accordion";
    const entries = new Map();
    const enabled = [];
    const open = new Set();
    const initial = new Set(expanded);

    for (const { id, label, content, disabled } of items) {
      const heading = doc.createElement("h2");
      heading.className = "cui-accordion-heading";
      const button = doc.createElement("button");
      button.className = "cui-accordion-trigger";
      button.type = "button";
      button.id = "cui-accordion-" + ++sequence;
      button.textContent = label;
      button.disabled = !!disabled;
      if (!disabled) enabled.push(button);
      const panel = doc.createElement("div");
      panel.className = "cui-accordion-panel";
      panel.id = button.id + "-panel";
      panel.setAttribute("role", "group");
      panel.setAttribute("aria-labelledby", button.id);
      panel.append(content);
      button.setAttribute("aria-controls", panel.id);
      panel.hidden = disabled || (!multiple && open.size > 0) || !initial.has(id);
      if (!panel.hidden) open.add(id);
      button.setAttribute("aria-expanded", String(!panel.hidden));
      button.onclick = () => toggle(id);
      heading.append(button);
      root.append(heading, panel);
      entries.set(id, { button, panel });
    }

    function show(id, visible) {
      const { button, panel } = entries.get(id);
      if (visible) open.add(id);
      else open.delete(id);
      button.setAttribute("aria-expanded", String(visible));
      if (!visible && panel.matches(":focus-within")) button.focus();
      panel.hidden = !visible;
    }
    function toggle(id, visible = !open.has(id)) {
      const entry = entries.get(id);
      if (!entry || entry.button.disabled || open.has(id) === visible) return false;
      if (visible && !multiple) {
        for (const current of open) show(current, false);
      }
      show(id, visible);
      onChange?.([...open]);
      return true;
    }
    root.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const index = enabled.indexOf(event.target);
      if (index < 0) return;
      const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: enabled.length - 1 };
      if (!Object.hasOwn(moves, event.key)) return;
      event.preventDefault();
      enabled[(moves[event.key] + enabled.length) % enabled.length].focus();
    };
    host.replaceChildren(root);
    return {
      element: root, toggle,
      get expanded() { return [...open]; },
      destroy() {
        root.onkeydown = null;
        for (const { button } of entries.values()) button.onclick = null;
        entries.clear();
        enabled.length = 0;
        open.clear();
        root.remove();
      },
    };
  };
})();
