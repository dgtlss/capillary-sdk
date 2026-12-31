globalThis.CapillaryButtonGroup = function CapillaryButtonGroup(host, options) {
  "use strict";
  const { label, items, onClick } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement("div");
  root.className = "cui-button-group";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const buttons = new Map();
  for (const { id, label, disabled, run } of items) {
    if (!id || buttons.has(id)) throw new Error("Each button needs a unique ID.");
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "cui-button";
    button.textContent = label;
    button.disabled = !!disabled;
    button.onclick = () => {
      run?.();
      onClick?.(id);
    };
    buttons.set(id, button);
    root.append(button);
  }

  // Every action stays in the normal tab order. Arrows are an optional shortcut.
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
  host.replaceChildren(root);
  return {
    focus(id) { (id === undefined ? root.querySelector(":enabled") : buttons.get(id))?.focus(); },
    setDisabled(id, disabled) {
      const button = buttons.get(id);
      if (!button) return;
      const focused = doc.activeElement === button;
      button.disabled = disabled;
      if (disabled && focused) root.querySelector(":enabled")?.focus();
    },
    setLabel(id, label) {
      const button = buttons.get(id);
      if (button) button.textContent = label;
    },
    destroy() {
      root.onkeydown = null;
      for (const button of buttons.values()) button.onclick = null;
      buttons.clear();
      root.remove();
      root.replaceChildren();
    },
  };
};
