(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryDateRangePicker = function CapillaryDateRangePicker(host, options) {
    const { label, name, names, value = ["", ""], min, max, required, disabled, hint, onChange } = options;
    const doc = host.ownerDocument;
    const id = "cui-date-range-picker-" + ++sequence;
    const probe = doc.createElement("input");
    probe.type = "date";
    function parse(next) {
      probe.value = next;
      if (!probe.value || typeof next !== "string") throw new RangeError("Invalid date.");
      return probe.valueAsNumber;
    }
    const earliest = min === undefined ? -Infinity : parse(min);
    const latest = max === undefined ? Infinity : parse(max);
    if (earliest > latest) throw new RangeError("Minimum exceeds maximum.");
    function checkDates(next) {
      if (!Array.isArray(next) || next.length !== 2) throw new TypeError("Expected two dates.");
      for (const date of next) if (date !== "") parse(date);
    }
    checkDates(value);

    const root = doc.createElement("fieldset");
    root.className = "cui-date-range-picker";
    const legend = doc.createElement("legend");
    legend.textContent = label + (required ? " (required)" : "");
    const row = doc.createElement("div");
    root.append(legend, row);
    if (hint) {
      const help = doc.createElement("div");
      help.id = id + "-hint";
      help.className = "cui-hint";
      help.textContent = hint;
      root.append(help);
    }
    const events = new AbortController();
    const { signal } = events;
    const errors = [];
    const labels = options.labels || ["Start date", "End date"];
    const inputs = [0, 1].map(index => {
      const field = doc.createElement("div");
      field.className = "cui-label";
      const caption = doc.createElement("label");
      caption.textContent = labels[index];
      const input = doc.createElement("input");
      input.type = "date";
      input.id = caption.htmlFor = id + "-" + index;
      input.className = "cui-input";
      if (names || name) input.name = names ? names[index] : name;
      if (min) input.min = min;
      if (max) input.max = max;
      input.required = !!required;
      input.disabled = !!disabled;
      input.defaultValue = value[index];
      const error = doc.createElement("output");
      error.className = "cui-error";
      error.id = input.id + "-error";
      errors.push(error);
      input.setAttribute("aria-describedby", hint ? id + "-hint " + error.id : error.id);
      field.append(caption, input, error);
      row.append(field);
      const reveal = () => { error.value = input.validationMessage; };
      input.addEventListener("invalid", reveal, { signal });
      input.addEventListener("blur", reveal, { signal });
      return input;
    });
    const [start, end] = inputs;
    function read() { return [start.value, end.value]; }
    function update(reveal = false) {
      // Keep the first date editable even when it moves past the current end.
      if (start.value && start.validity.valid) end.min = start.value;
      else if (min) end.min = min;
      else end.removeAttribute("min");
      for (const [index, input] of inputs.entries()) {
        if (reveal || errors[index].value || (input === end && end.validity.rangeUnderflow)) {
          errors[index].value = input.validationMessage;
        }
      }
      return inputs.every(input => !input.willValidate || input.validity.valid);
    }
    update();
    host.replaceChildren(root);
    row.addEventListener("input", () => {
      update();
      onChange?.(read());
    }, { signal });
    // A reset button may yield to microtasks during event dispatch, before
    // the browser has restored the defaults. Wait one task in that case.
    let resetTimer;
    start.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (signal.aborted) return;
      function sync() {
        if (event.defaultPrevented) return;
        update();
      }
      clearTimeout(resetTimer);
      if (event.eventPhase) resetTimer = setTimeout(sync, 0);
      else sync();
    }), { signal });

    return {
      get value() { return read(); },
      set(next) {
        if (signal.aborted) return;
        checkDates(next);
        [start.value, end.value] = next;
        update();
      },
      setDisabled(next) {
        if (signal.aborted) return;
        for (const input of inputs) input.disabled = next;
        update();
      },
      validate() { return update(true); },
      focus(index = 0) { inputs[index].focus(); },
      destroy() { events.abort(); clearTimeout(resetTimer); root.remove(); },
    };
  };
})();
