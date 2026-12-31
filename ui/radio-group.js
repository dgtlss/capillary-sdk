(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryRadioGroup = function CapillaryRadioGroup(host, options) {
    const { label, name, items, value, disabled, required, hint, onChange } = options;
    const doc = host.ownerDocument;
    const id = "cui-radio-group-" + ++sequence;
    const root = doc.createElement("div");
    root.className = "cui-radio-group";
    root.setAttribute("role", "radiogroup");
    const title = doc.createElement("div");
    title.id = id + "-label";
    title.textContent = label;
    root.setAttribute("aria-labelledby", title.id);
    if (required) {
      root.setAttribute("aria-required", "true");
      const marker = doc.createElement("span");
      marker.className = "cui-hint";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = " (required)";
      title.append(marker);
    }
    root.append(title);
    if (hint) {
      const detail = doc.createElement("div");
      detail.className = "cui-hint";
      detail.id = id + "-hint";
      detail.textContent = hint;
      root.append(detail);
    }

    if (new Set(items.map(item => item.value)).size !== items.length) {
      throw new TypeError("Each radio item needs a unique value.");
    }
    const enabled = [];
    for (const item of items) {
      const row = doc.createElement("label");
      const input = doc.createElement("input");
      input.type = "radio";
      input.name = name || id;
      input.value = item.value;
      input.disabled = !!(disabled || item.disabled);
      input.required = !!required;
      input.defaultChecked = !item.disabled && item.value === value;
      if (!item.disabled) enabled.push(input);
      const caption = doc.createElement("span");
      caption.textContent = item.label;
      row.append(input, caption);
      root.append(row);
    }

    const error = doc.createElement("output");
    error.className = "cui-error";
    error.id = id + "-error";
    root.append(error);
    root.setAttribute("aria-describedby", hint ? id + "-hint " + error.id : error.id);
    const events = new AbortController();
    const { signal } = events;
    root.addEventListener("invalid", event => {
      if (!error.value) error.value = event.target.validationMessage;
    }, { capture: true, signal });
    root.addEventListener("change", event => {
      error.value = "";
      onChange?.(event.target.value);
    }, { signal });
    host.replaceChildren(root);

    // A private name enables native radio navigation without submitting an unnamed group.
    if (!name && enabled.length) {
      const first = enabled[0];
      const owner = first.form || (root.isConnected ? root.getRootNode() : doc);
      owner.addEventListener("formdata", event => {
        if (event.target === first.form) event.formData.delete(id);
      }, { signal });
    }

    const selected = () => enabled.find(input => input.checked);
    return {
      get value() { return selected()?.value; },
      set(next) {
        if (signal.aborted) return;
        const input = next === undefined ? selected() : enabled.find(item => item.value === next);
        if (!input) return;
        input.checked = next !== undefined;
        error.value = "";
      },
      setDisabled(next) {
        if (signal.aborted) return;
        for (const input of enabled) input.disabled = next;
        if (next) error.value = "";
      },
      focus() { (selected() || enabled[0])?.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
