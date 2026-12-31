(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillarySlider = function CapillarySlider(host, options) {
    const { label, name, min = 0, max = 100, step = 1, value, disabled, hint, onChange } = options;
    if (![min, max, step].every(Number.isFinite) || min > max || step <= 0) {
      throw new RangeError("Invalid slider limits or step.");
    }
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-slider";
    const caption = doc.createElement("label");
    caption.textContent = label;
    const input = doc.createElement("input");
    input.id = caption.htmlFor = "cui-slider-" + ++sequence;
    input.min = min;
    input.max = max;
    input.step = step;
    if (value !== undefined) {
      if (!Number.isFinite(value)) throw new RangeError("Expected a finite slider value.");
      input.defaultValue = value;
    }
    // Set the type last so an omitted value starts at the configured midpoint.
    input.type = "range";
    input.disabled = !!disabled;
    if (name) input.name = name;

    // Let the browser clamp and round before setting the readout's reset value.
    const output = doc.createElement("output");
    output.htmlFor.add(input.id);
    output.defaultValue = input.value;
    root.append(caption, output, input);
    if (hint) {
      const detail = doc.createElement("div");
      detail.className = "cui-hint";
      detail.id = input.id + "-hint";
      detail.textContent = hint;
      input.setAttribute("aria-describedby", detail.id);
      root.append(detail);
    }

    const events = new AbortController();
    const { signal } = events;
    function update() {
      if (output.value === input.value) return;
      output.value = input.value;
      onChange?.(input.valueAsNumber);
    }
    input.addEventListener("input", update, { signal });
    input.addEventListener("change", update, { signal });
    host.replaceChildren(root);
    return {
      get value() { return input.valueAsNumber; },
      set(next) {
        if (signal.aborted) return;
        if (!Number.isFinite(next)) throw new RangeError("Expected a finite slider value.");
        input.valueAsNumber = next;
        output.value = input.value;
      },
      setDisabled(next) { if (!signal.aborted) input.disabled = next; },
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
