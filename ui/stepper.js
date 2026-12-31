globalThis.CapillaryStepper = function CapillaryStepper(host, options) {
  "use strict";
  const { label, items, value, onChange } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement("ol");
  root.className = "cui-stepper";
  root.setAttribute("role", "list");
  root.setAttribute("aria-label", label);
  const buttons = new Map();
  let active;

  function select(id, notify = true) {
    const next = buttons.get(id);
    if (!next || next.disabled) return false;
    if (id === active) return true;
    active = id;
    let complete = true;
    for (const button of buttons.values()) {
      if (button === next) {
        complete = false;
        button.setAttribute("aria-current", "step");
      } else button.removeAttribute("aria-current");
      button.classList.toggle("cui-step-complete", complete);
      if (complete) button.setAttribute("aria-description", "Completed");
      else button.removeAttribute("aria-description");
    }
    if (root.contains(doc.activeElement)) next.focus();
    if (notify) onChange?.(id);
    return true;
  }
  function move(step) {
    const ids = [...buttons.keys()].filter(id => !buttons.get(id).disabled);
    return select(ids[ids.indexOf(active) + step]);
  }

  for (const { id, label, disabled } of items) {
    if (!id || buttons.has(id)) throw new Error("Each step needs a unique ID.");
    const li = doc.createElement("li");
    const button = doc.createElement("button");
    button.type = "button";
    button.disabled = !!disabled;
    const number = doc.createElement("span");
    number.setAttribute("aria-hidden", "true");
    number.textContent = String(buttons.size + 1);
    button.append(number, label);
    button.onclick = () => select(id);
    buttons.set(id, button);
    li.append(button);
    root.append(li);
  }
  root.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const enabled = [...root.querySelectorAll("button:enabled")];
    const i = enabled.indexOf(event.target);
    if (i < 0) return;
    const step = getComputedStyle(root).direction === "rtl" ? -1 : 1;
    const moves = { ArrowLeft: i - step, ArrowRight: i + step, ArrowUp: i - 1, ArrowDown: i + 1,
      Home: 0, End: enabled.length - 1 };
    if (!Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    enabled[moves[event.key]]?.focus();
  };
  if (!select(value, false)) {
    for (const id of buttons.keys()) if (select(id, false)) break;
  }
  host.replaceChildren(root);
  return {
    get value() { return active; },
    select(id) { return select(id); },
    next() { return move(1); },
    previous() { return move(-1); },
    focus() { buttons.get(active)?.focus(); },
    destroy() {
      root.onkeydown = null;
      for (const button of buttons.values()) button.onclick = null;
      buttons.clear();
      root.remove();
    },
  };
};
