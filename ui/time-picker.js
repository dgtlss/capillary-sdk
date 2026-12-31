(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryTimePicker = function CapillaryTimePicker(host, options) {
    const { label, name, value = "", min, max, step, required, disabled, hint, onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-time-picker cui-label";
    const caption = doc.createElement("label");
    caption.textContent = label + (required ? " (required)" : "");
    const input = doc.createElement("input");
    input.id = caption.htmlFor = "cui-time-picker-" + ++sequence;
    input.className = "cui-input";
    input.type = "time";
    if (name) input.name = name;
    input.required = !!required;
    input.disabled = !!disabled;
    const probe = doc.createElement("input");
    probe.type = "time";
    function parse(next) {
      probe.value = next;
      if (!probe.value || typeof next !== "string") throw new RangeError("Invalid time.");
      return probe.valueAsNumber;
    }
    if (min !== undefined) input.min = min;
    if (max !== undefined) input.max = max;
    if ((min === undefined ? -Infinity : parse(min)) > (max === undefined ? Infinity : parse(max))) {
      throw new RangeError("Minimum exceeds maximum.");
    }
    function format(next) {
      if (next !== "") parse(next);
      return next;
    }
    if (step !== undefined) {
      if (step !== "any" && (!Number.isFinite(step) || step <= 0)) throw new RangeError("Invalid step.");
      input.step = step;
    }
    input.defaultValue = format(value);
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
    function read() { return input.value; }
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
        input.value = format(next);
        if (error.value) validate();
      },
      setDisabled(next) { if (!signal.aborted) { input.disabled = next; error.value = ""; } },
      validate,
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
