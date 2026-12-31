(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryNumberInput = function CapillaryNumberInput(host, options) {
    const { label, name, value = null, min, max, step, required, disabled, hint, onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-number-input cui-label";
    const caption = doc.createElement("label");
    caption.textContent = label + (required ? " (required)" : "");
    const input = doc.createElement("input");
    input.id = caption.htmlFor = "cui-number-input-" + ++sequence;
    input.className = "cui-input";
    input.type = "number";
    if (name) input.name = name;
    input.required = !!required;
    input.disabled = !!disabled;
    function format(next) {
      if (!Number.isFinite(next)) throw new RangeError("Expected a finite number.");
      return String(next);
    }
    if (min !== undefined) input.min = format(min);
    if (max !== undefined) input.max = format(max);
    if (min > max) throw new RangeError("Minimum exceeds maximum.");
    if (step !== undefined) {
      if (step !== "any" && (!Number.isFinite(step) || step <= 0)) throw new RangeError("Invalid step.");
      input.step = step;
    }
    input.defaultValue = value === null ? "" : format(value);
    root.append(caption, input);
    const help = doc.createElement("span");
    if (hint) {
      help.className = "cui-hint";
      help.id = input.id + "-hint";
      help.textContent = hint;
      root.append(help);
    }
    const error = doc.createElement("output");
    error.className = "cui-error";
    error.id = input.id + "-error";
    root.append(error);
    input.setAttribute("aria-describedby", hint ? help.id + " " + error.id : error.id);

    const events = new AbortController();
    const { signal } = events;
    function validate() {
      error.value = input.validationMessage;
      return !input.willValidate || input.validity.valid;
    }
    function read() { return input.value === "" ? null : input.valueAsNumber; }
    input.addEventListener("input", () => {
      if (error.value) validate();
      onChange?.(read());
    }, { signal });
    input.addEventListener("blur", validate, { signal });
    input.addEventListener("invalid", validate, { signal });
    host.replaceChildren(root);
    return {
      element: input,
      get value() { return read(); },
      set(next) {
        if (signal.aborted) return;
        input.value = next === null ? "" : format(next);
        if (error.value) validate();
      },
      setDisabled(next) { if (!signal.aborted) { input.disabled = next; error.value = ""; } },
      validate,
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
