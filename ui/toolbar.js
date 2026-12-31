globalThis.CapillaryToolbar = function CapillaryToolbar(host, options) {
  "use strict";
  const { label, items } = options;
  const bar = document.createElement("div");
  bar.className = "cui-toolbar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", label);
  const buttons = new Map();
  let current;

  function rove(button) {
    if (current) current.tabIndex = -1;
    current = button;
    if (current) current.tabIndex = 0;
  }
  function setPressed(id, pressed) {
    buttons.get(id)?.setAttribute("aria-pressed", String(pressed));
  }
  function setDisabled(id, disabled) {
    const button = buttons.get(id);
    if (!button || button.disabled === disabled) return;
    const focused = button === document.activeElement;
    button.disabled = disabled;
    if (!current || current.disabled) {
      rove(bar.querySelector("button:enabled"));
      if (focused) current?.focus();
    }
  }
  for (const { id, label, disabled = false, pressed, run } of items) {
    if (!id || buttons.has(id)) throw new Error("Each toolbar item needs a unique ID.");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = disabled;
    button.tabIndex = -1;
    buttons.set(id, button);
    if (pressed !== undefined) setPressed(id, pressed);
    if (!current && !disabled) rove(button);
    button.onfocus = () => rove(button);
    button.onclick = () => {
      rove(button);
      if (!button.hasAttribute("aria-pressed")) return run?.();
      const next = button.getAttribute("aria-pressed") !== "true";
      setPressed(id, next);
      run?.(next);
    };
    bar.append(button);
  }
  bar.onkeydown = e => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const enabled = [...bar.querySelectorAll("button:enabled")];
    const i = enabled.indexOf(e.target);
    if (i < 0) return;
    const step = getComputedStyle(bar).direction === "rtl" ? -1 : 1;
    const moves = { ArrowLeft: i - step, ArrowRight: i + step, Home: 0, End: enabled.length - 1 };
    if (!Object.hasOwn(moves, e.key)) return;
    e.preventDefault();
    enabled[(moves[e.key] + enabled.length) % enabled.length].focus();
  };
  host.replaceChildren(bar);
  return {
    setDisabled, setPressed,
    destroy() {
      bar.onkeydown = null;
      for (const button of buttons.values()) button.onfocus = button.onclick = null;
      buttons.clear();
      current = undefined;
      bar.remove();
    },
  };
};
