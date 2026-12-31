(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryPropertyInspector = function CapillaryPropertyInspector(host, options) {
    const { label, groups, onChange } = options;
    const prefix = "cui-property-" + ++sequence + "-";
    const entries = new Map();
    const events = new AbortController();
    const { signal } = events;
    function element(tag, text = "") {
      const node = host.ownerDocument.createElement(tag);
      node.textContent = text;
      return node;
    }
    const root = element("div");
    root.className = "cui-property-inspector";
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", label);
    root.append(element("strong", label));

    function addField(section, field) {
      const { name, label, type, value, options, min, max, step } = field;
      if (typeof name !== "string" || !name.trim() || entries.has(name))
        throw new TypeError("Each property needs a unique name.");
      const row = element("div"), caption = element("label", label);
      const input = element(type === "select" ? "select" : "input");
      input.name = name;
      input.id = caption.htmlFor = prefix + entries.size;
      if (type !== "checkbox") input.className = "cui-input";
      row.append(caption, input);
      section.append(row);

      if (type === "select") {
        if (!Array.isArray(options) || options.some(choice => typeof choice !== "string") || !options.includes(value))
          throw new TypeError("Expected a list of choices including the value for " + name + ".");
        for (const choice of options) {
          const item = element("option", choice);
          item.value = choice;
          input.append(item);
        }
      } else if (type === "number") {
        if (!Number.isFinite(value) || [min, max, step].some(n => n !== undefined && !Number.isFinite(n)) ||
            step <= 0 || min > max)
          throw new RangeError("Invalid number or limits for " + name + ".");
        input.type = "number";
        input.required = true;
        if (min !== undefined) input.min = min;
        if (max !== undefined) input.max = max;
        input.step = step ?? "any";
      } else if ((type === "checkbox" && typeof value === "boolean") || (type === "text" && typeof value === "string")) {
        input.type = type;
      } else {
        throw new TypeError("Invalid property type or value for " + name + ".");
      }

      const error = element("span");
      error.className = "cui-error";
      error.id = input.id + "-error";
      error.setAttribute("role", "alert");
      row.append(error);
      const entry = { value, reset };
      function mark(message) {
        if (message === error.textContent) return;
        error.textContent = message;
        if (message) {
          input.setAttribute("aria-invalid", "true");
          input.setAttribute("aria-describedby", error.id);
        } else {
          input.removeAttribute("aria-invalid");
          input.removeAttribute("aria-describedby");
        }
      }
      function restore() {
        if (type === "checkbox") input.checked = entry.value;
        else input.value = entry.value;
        mark("");
      }
      function reset() {
        entry.value = value;
        restore();
      }
      function edit() {
        if (type === "select" && input.selectedIndex < 0) return restore();
        if (!input.validity.valid) return mark(input.validationMessage);
        mark("");
        const next = type === "checkbox" ? input.checked : type === "number" ? input.valueAsNumber : input.value;
        if (next === entry.value) return;
        entry.value = next;
        onChange?.(name, next);
      }
      restore();
      if (!input.validity.valid || (type === "text" && input.value !== value))
        throw new RangeError("Invalid initial value for " + name + ".");
      input.addEventListener("input", edit, { signal });
      input.addEventListener("change", edit, { signal });
      input.addEventListener("keydown", event => {
        if (!event.isComposing && event.key === "Escape" && !input.validity.valid) {
          event.preventDefault();
          event.stopPropagation();
          restore();
        }
      }, { signal });
      entries.set(name, entry);
    }

    for (const group of groups) {
      const section = element("details");
      section.open = true;
      section.append(element("summary", group.label));
      for (const field of group.fields) addField(section, field);
      root.append(section);
    }
    host.replaceChildren(root);
    return {
      get values() { return Object.fromEntries(Array.from(entries, ([name, entry]) => [name, entry.value])); },
      reset() {
        if (signal.aborted) return;
        for (const entry of entries.values()) entry.reset();
      },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
