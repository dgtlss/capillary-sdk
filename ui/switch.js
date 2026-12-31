(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillarySwitch = function CapillarySwitch(host, options) {
    const { label, name, value, checked, disabled, hint, onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-switch";
    const row = doc.createElement("label");
    const input = doc.createElement("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.defaultChecked = !!checked;
    input.disabled = !!disabled;
    if (name) input.name = name;
    if (value !== undefined) input.value = value;
    const caption = doc.createElement("span");
    caption.textContent = label;
    row.append(input, caption);
    root.append(row);
    if (hint) {
      const detail = doc.createElement("div");
      detail.className = "cui-hint";
      detail.id = "cui-switch-hint-" + ++sequence;
      detail.textContent = hint;
      input.setAttribute("aria-describedby", detail.id);
      root.append(detail);
    }

    const events = new AbortController();
    input.addEventListener("change", () => onChange?.(input.checked), { signal: events.signal });
    host.replaceChildren(root);
    return {
      get checked() { return input.checked; },
      set(next) { if (!events.signal.aborted) input.checked = next; },
      setDisabled(next) { if (!events.signal.aborted) input.disabled = next; },
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
