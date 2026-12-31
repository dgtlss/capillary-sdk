(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryForm = function CapillaryForm(host, options) {
    const { title, description, fields, submit = "Save", success = "Saved", onSubmit } = options;
    const prefix = "cui-inline-" + ++sequence;
    const form = document.createElement("form");
    form.noValidate = true;
    form.className = "cui-form cui-inline-form";
    function element(tag, className, text = "") {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      return node;
    }
    const heading = element("h2", "cui-title", title);
    heading.id = prefix;
    form.setAttribute("aria-labelledby", prefix);
    form.append(heading);
    if (description) form.append(element("p", "cui-description", description));
    if (new Set(fields.map(f => f.name)).size !== fields.length || fields.some(f => !f.name)) {
      throw new Error("Each field needs a unique name.");
    }

    const entries = fields.map((field, i) => {
      const row = element("div", "cui-label");
      const label = element("label", "", field.label);
      const input = element(field.options ? "select" : field.type === "textarea" ? "textarea" : "input", "cui-input");
      input.id = label.htmlFor = prefix + "-" + i;
      input.name = field.name;
      if (field.options) {
        for (const choice of field.options) input.add(new Option(choice, choice));
      } else {
        if (field.type === "textarea") input.rows = field.rows || 4;
        else input.type = field.type || "text";
        for (const key of ["maxLength", "minLength", "min", "max", "step", "placeholder", "inputMode", "autocomplete"]) {
          if (field[key] !== undefined) input[key] = field[key];
        }
      }
      if (field.required) {
        input.required = true;
        label.append(element("span", "cui-required", " (required)"));
      }
      if (field.value !== undefined) input.value = field.value;
      const error = element("span", "cui-error");
      error.id = input.id + "-error";
      row.append(label, input, error);
      return { field, row, input, error, initial: input.value };
    });

    const actions = element("div", "cui-actions");
    const save = element("button", "cui-button " + (options.danger ? "cui-danger" : "cui-primary"), submit);
    save.type = "submit";
    const status = element("span", "cui-status");
    status.setAttribute("role", "status");
    const alert = element("div", "cui-error");
    alert.setAttribute("role", "alert");
    actions.append(status, save);
    let busy = false, destroyed = false;
    function mark({ input, error }, message) {
      error.textContent = message;
      if (message) {
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", error.id);
      } else {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
      }
    }
    for (const entry of entries) {
      entry.input.oninput = entry.input.onchange = () => {
        mark(entry, "");
        alert.textContent = status.textContent = "";
      };
    }
    async function send() {
      if (busy || destroyed) return false;
      const values = Object.fromEntries(entries.map(({ field, input }) => [field.name, input.value]));
      let first;
      alert.textContent = status.textContent = "";
      try {
        for (const entry of entries) {
          const { input, field } = entry;
          const message = input.validationMessage || field.validate?.(input.value, values) || "";
          mark(entry, message);
          if (message) first ??= entry;
        }
        if (first) {
          alert.textContent = first.field.label + " — " + first.error.textContent;
          first.input.focus();
          return false;
        }
        busy = save.disabled = true;
        for (const { input } of entries) input.disabled = true;
        await onSubmit(values);
        if (!destroyed) status.textContent = success;
        return true;
      } catch (reason) {
        if (!destroyed) alert.textContent = reason?.message || "Could not save. Try again.";
        return false;
      } finally {
        if (busy && !destroyed) {
          busy = save.disabled = false;
          for (const { input } of entries) input.disabled = false;
          if (document.activeElement === document.body) save.focus();
        }
      }
    }
    form.onsubmit = event => { event.preventDefault(); send(); };
    form.append(...entries.map(entry => entry.row), alert, actions);
    host.replaceChildren(form);
    return {
      submit: send,
      reset() {
        if (busy || destroyed) return;
        alert.textContent = status.textContent = "";
        for (const entry of entries) {
          entry.input.value = entry.initial;
          mark(entry, "");
        }
      },
      destroy() { destroyed = true; host.replaceChildren(); },
    };
  };
})();
