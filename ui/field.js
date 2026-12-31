// Shared by the three native text and choice fields. Load once before their scripts.
(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryField = function CapillaryField(host, control, options) {
    const { id, name, label, hint, disabled, required, validate, onChange } = options;
    const key = "cui-field-" + ++sequence;
    const root = host.ownerDocument.createElement("div");
    root.className = "cui-label cui-field";
    const caption = host.ownerDocument.createElement("label");
    caption.htmlFor = control.id = id || key;
    caption.textContent = label + (required ? " (required)" : "");
    control.classList.add("cui-input");
    if (name) control.name = name;
    control.required = !!required;
    control.disabled = !!disabled;
    root.append(caption, control);
    const help = host.ownerDocument.createElement("span");
    if (hint) {
      help.id = key + "-hint";
      help.className = "cui-field-hint";
      help.textContent = hint;
      root.append(help);
    }
    const error = host.ownerDocument.createElement("span");
    error.id = key + "-error";
    error.className = "cui-error";
    error.setAttribute("role", "alert");
    root.append(error);

    const events = new AbortController();
    const { signal } = events;
    let touched = false;
    function check(reveal = touched) {
      touched = reveal;
      control.setCustomValidity("");
      if (control.willValidate && control.validity.valid && validate) {
        control.setCustomValidity(validate(control.value) || "");
      }
      const message = touched ? control.validationMessage : "";
      if (message !== error.textContent) error.textContent = message;
      if (message) control.setAttribute("aria-invalid", "true");
      else control.removeAttribute("aria-invalid");
      const description = [help.id, message && error.id].filter(Boolean).join(" ");
      if (description) control.setAttribute("aria-describedby", description);
      else control.removeAttribute("aria-describedby");
      return !control.willValidate || control.validity.valid;
    }
    check();
    host.replaceChildren(root);
    control.addEventListener(control.localName === "select" ? "change" : "input", () => {
      check();
      onChange?.(control.value);
    }, { signal });
    for (const type of ["blur", "invalid"]) {
      control.addEventListener(type, () => check(true), { signal });
    }
    // The reset event runs before the browser restores the default values.
    control.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (!signal.aborted && !event.defaultPrevented) check(false);
    }), { signal });
    return {
      element: control,
      get value() { return control.value; },
      set(value) { control.value = value; check(); },
      setDisabled(value) { control.disabled = value; check(); },
      validate() { return check(true); },
      focus() { control.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
