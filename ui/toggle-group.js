globalThis.CapillaryToggleGroup = function CapillaryToggleGroup(host, options) {
  "use strict";
  const { label, items, multiple = false, value, onChange } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement("div");
  root.className = "cui-toggle-group";
  root.setAttribute("role", "toolbar");
  root.setAttribute("aria-label", label);
  const buttons = new Map();
  let selected = new Set(), current;

  function rove(button) {
    if (current) current.tabIndex = -1;
    current = button;
    if (current) current.tabIndex = 0;
  }
  function read() {
    return multiple ? [...selected] : selected.values().next().value;
  }
  function set(next) {
    const ids = Array.isArray(next) ? next : next === undefined ? [] : [next];
    if ((!multiple && ids.length > 1) || ids.some(id => !buttons.has(id))) return false;
    selected = new Set(ids);
    for (const [id, button] of buttons) button.setAttribute("aria-pressed", String(selected.has(id)));
    if (!root.contains(doc.activeElement)) {
      rove(root.querySelector("[aria-pressed=true]:enabled") || root.querySelector(":enabled"));
    }
    return true;
  }

  for (const { id, label, disabled } of items) {
    if (!id || buttons.has(id)) throw new Error("Each toggle needs a unique ID.");
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = !!disabled;
    button.tabIndex = -1;
    button.onfocus = () => rove(button);
    button.onclick = () => {
      const ids = multiple ? new Set(selected) : new Set();
      if (selected.has(id)) ids.delete(id);
      else ids.add(id);
      set([...ids]);
      rove(button);
      onChange?.(read());
    };
    buttons.set(id, button);
    root.append(button);
  }
  root.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const enabled = [...root.querySelectorAll(":enabled")];
    const i = enabled.indexOf(event.target);
    if (i < 0) return;
    const step = getComputedStyle(root).direction === "rtl" ? -1 : 1;
    const moves = { ArrowLeft: i - step, ArrowRight: i + step, Home: 0, End: enabled.length - 1 };
    if (!Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    enabled[(moves[event.key] + enabled.length) % enabled.length].focus();
  };
  if (!set(value)) throw new RangeError("Invalid toggle selection.");
  host.replaceChildren(root);
  return {
    get value() { return read(); },
    set,
    focus() { current?.focus(); },
    setDisabled(id, disabled) {
      const button = buttons.get(id);
      if (!button) return;
      const focused = doc.activeElement === button;
      button.disabled = disabled;
      if (!current || current.disabled) rove(root.querySelector(":enabled"));
      if (disabled && focused) current?.focus();
    },
    destroy() {
      root.onkeydown = null;
      for (const button of buttons.values()) button.onclick = button.onfocus = null;
      buttons.clear();
      current = undefined;
      root.remove();
      root.replaceChildren();
    },
  };
};
