(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryCheckbox = function CapillaryCheckbox(host, options) {
    const { label, name, value, checked, disabled, required, hint, onChange } = options;
    const doc = host.ownerDocument;
    const id = "cui-checkbox-" + ++sequence;
    const root = doc.createElement("div");
    root.className = "cui-checkbox";
    const row = doc.createElement("label");
    const input = doc.createElement("input");
    input.type = "checkbox";
    input.defaultChecked = !!checked;
    input.disabled = !!disabled;
    input.required = !!required;
    if (name) input.name = name;
    if (value !== undefined) input.value = value;
    const caption = doc.createElement("span");
    caption.textContent = label;
    if (required) {
      const marker = doc.createElement("span");
      marker.className = "cui-hint";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = " (required)";
      caption.append(marker);
    }
    row.append(input, caption);
    root.append(row);
    if (hint) {
      const detail = doc.createElement("div");
      detail.className = "cui-hint";
      detail.id = id + "-hint";
      detail.textContent = hint;
      root.append(detail);
    }

    // An output with an empty default also clears on a native form reset.
    const error = doc.createElement("output");
    error.className = "cui-error";
    error.id = id + "-error";
    root.append(error);
    input.setAttribute("aria-describedby", hint ? id + "-hint " + error.id : error.id);
    const events = new AbortController();
    const { signal } = events;
    input.addEventListener("invalid", () => { error.value = input.validationMessage; }, { signal });
    input.addEventListener("change", () => {
      error.value = "";
      onChange?.(input.checked);
    }, { signal });
    host.replaceChildren(root);

    return {
      get checked() { return input.checked; },
      set(next) {
        if (signal.aborted) return;
        input.checked = next;
        error.value = "";
      },
      setDisabled(next) {
        if (signal.aborted) return;
        input.disabled = next;
        if (next) error.value = "";
      },
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
