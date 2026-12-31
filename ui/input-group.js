(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryInputGroup = function CapillaryInputGroup(host, options) {
    const { label, id, type = "text", value = "", prefix, suffix, actions = [], onChange } = options;
    if (!["text", "search", "email", "password", "tel", "url", "number"].includes(type)) {
      throw new TypeError("Unsupported input type.");
    }
    const doc = host.ownerDocument;
    const key = "cui-input-group-" + ++sequence;
    const root = doc.createElement("div");
    root.className = "cui-label cui-input-group";
    const caption = doc.createElement("label");
    const row = doc.createElement("div");
    row.className = "cui-input-group-row";
    const field = doc.createElement("div");
    field.className = "cui-input-group-field";
    const input = doc.createElement("input");
    caption.htmlFor = input.id = id || key;
    caption.textContent = label + (options.required ? " (required)" : "");
    input.type = type;
    for (const prop of ["name", "required", "readOnly", "placeholder", "inputMode", "autocomplete",
      "min", "max", "step", "minLength", "maxLength", "pattern"]) {
      if (options[prop] !== undefined) input[prop] = options[prop];
    }
    input.defaultValue = value;

    const descriptions = [];
    function affix(side, content) {
      if (content == null || content === "") return;
      const part = doc.createElement("span");
      part.className = "cui-input-group-" + side;
      part.id = key + "-" + side;
      part.append(content);
      descriptions.push(part.id);
      field.append(part);
    }
    affix("prefix", prefix);
    field.append(input);
    affix("suffix", suffix);
    if (descriptions.length) input.setAttribute("aria-describedby", descriptions.join(" "));
    row.append(field);
    root.append(caption, row);

    const events = new AbortController();
    const { signal } = events;
    input.addEventListener("input", () => onChange?.(input.value), { signal });
    const buttons = actions.map(({ label, disabled, run }) => {
      const button = doc.createElement("button");
      button.className = "cui-button";
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => {
        if (!button.matches(":disabled")) run(input.value, control);
      }, { signal });
      row.append(button);
      return { button, disabled };
    });
    function setDisabled(next) {
      input.disabled = next;
      for (const { button, disabled } of buttons) button.disabled = next || !!disabled;
    }
    const control = {
      element: input,
      get value() { return input.value; },
      set(next) { input.value = next; },
      setDisabled,
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
    setDisabled(!!options.disabled);
    host.replaceChildren(root);
    return control;
  };
})();
