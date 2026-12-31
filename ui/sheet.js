(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillarySheet = function CapillarySheet(host, options) {
    const { title, label = title, fields, description, side = "end", submit = "Save",
      cancel = "Cancel", onSubmit } = options;
    if (new Set(fields.map(field => field.name)).size !== fields.length || fields.some(field => !field.name)) {
      throw new Error("Each field needs a unique name.");
    }
    const id = "cui-sheet-" + ++sequence;
    const events = new AbortController();
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal });
    function element(tag, className, text = "") {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      if (tag === "button") node.type = "button";
      return node;
    }

    const trigger = element("button", "cui-button cui-sheet", label);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", id);
    const panel = element("dialog", "cui-sheet-panel");
    panel.id = id;
    panel.setAttribute("aria-labelledby", id + "-title");
    const heading = element("h2", "cui-title", title);
    heading.id = id + "-title";
    panel.dataset.side = side;
    const header = element("div", "cui-sheet-header");
    header.append(heading);
    if (description) {
      const summary = element("p", "cui-description", description);
      summary.id = id + "-description";
      header.append(summary);
      panel.setAttribute("aria-describedby", summary.id);
    }
    const form = element("form", "cui-sheet-form");
    const body = element("div", "cui-form");
    const entries = fields.map((field, index) => {
      const row = element("label", "cui-label", field.label);
      const control = element(field.options ? "select" : field.type === "textarea" ? "textarea" : "input", "cui-input");
      control.id = row.htmlFor = id + "-" + index;
      control.name = field.name;
      if (field.options) {
        for (const choice of field.options) control.add(new Option(choice, choice));
      } else {
        if (field.type === "textarea") control.rows = field.rows || 4;
        else control.type = field.type || "text";
        for (const key of ["maxLength", "placeholder", "inputMode"]) {
          if (field[key] !== undefined) control[key] = field[key];
        }
      }
      if (field.value !== undefined) control.value = field.value;
      if (field.required) {
        control.required = true;
        row.append(" (required)");
      }
      const clear = () => control.setCustomValidity("");
      listen(control, "input", clear);
      listen(control, "change", clear);
      row.append(control);
      body.append(row);
      return { field, control };
    });
    const footer = element("div", "cui-sheet-footer");
    const error = element("div", "cui-error");
    error.setAttribute("role", "alert");
    const actions = element("div", "cui-actions");
    const back = element("button", "cui-button", cancel);
    listen(back, "click", close);
    const save = element("button", "cui-button cui-primary", submit);
    save.type = "submit";
    actions.append(back, save);
    footer.append(error, actions);
    form.append(body, footer);
    panel.append(header, form);
    host.replaceChildren(trigger, panel);

    function read() {
      return Object.fromEntries(entries.map(({ field, control }) => [field.name, control.value]));
    }
    let values = read(), busy = false;
    function setBusy(next) {
      busy = back.disabled = save.disabled = next;
      for (const { control } of entries) control.disabled = next;
      panel.setAttribute("aria-busy", String(next));
    }
    listen(form, "submit", async event => {
      event.preventDefault();
      if (busy || !panel.open) return;
      error.textContent = "";
      const draft = read();
      try {
        for (const { field, control } of entries) {
          control.setCustomValidity(field.validate?.(control.value) || "");
          if (!control.reportValidity()) return;
        }
        setBusy(true);
        await onSubmit?.({ ...draft });
        if (events.signal.aborted) return;
        values = draft;
        setBusy(false);
        close();
      } catch (reason) {
        if (events.signal.aborted) return;
        setBusy(false);
        error.textContent = reason?.message || "Could not save. Try again.";
        save.focus();
      }
    });

    function open() {
      if (events.signal.aborted || panel.open || !panel.isConnected) return;
      for (const { field, control } of entries) {
        control.setCustomValidity("");
        control.value = values[field.name];
      }
      error.textContent = "";
      if (document.activeElement === document.body) trigger.focus({ preventScroll: true });
      panel.showModal();
    }
    function close() {
      if (!panel.open || busy) return;
      panel.close();
    }
    listen(trigger, "click", () => {
      trigger.focus({ preventScroll: true });
      open();
    });
    listen(panel, "cancel", event => {
      event.preventDefault();
      close();
    });

    return {
      trigger, open, close,
      get isOpen() { return panel.open; },
      get values() { return { ...values }; },
      get busy() { return busy; },
      destroy() {
        events.abort();
        panel.close();
        panel.remove();
        trigger.remove();
      },
    };
  };
})();
