(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillarySettingsWindow = function CapillarySettingsWindow(host, options) {
    const { label = "Settings", groups, selected = groups[0]?.id, onChange, onSelect } = options;
    const events = new AbortController();
    const { signal } = events;
    const sections = new Map(), fields = new Map();
    let current;
    function element(tag, text = "") {
      const node = document.createElement(tag);
      node.textContent = text;
      return node;
    }
    const root = element("div");
    root.className = "cui-settings-window";
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", label);
    const menu = element("div");
    menu.className = "cui-settings-menu";
    menu.setAttribute("role", "group");
    menu.setAttribute("aria-label", "Preference groups");
    const body = element("div");
    body.className = "cui-settings-body";
    root.append(element("strong", label), menu, body);

    function addField(section, field) {
      const { name, label, description, type, value, disabled = false } = field;
      if (!name || fields.has(name)) throw new Error("Each preference needs a unique name.");
      const row = element("div"), caption = element("div");
      const title = element("label", label);
      const input = element(type === "select" ? "select" : "input");
      input.id = title.htmlFor = "cui-preference-" + ++sequence;
      input.disabled = disabled;
      caption.append(title);
      if (description) {
        const hint = element("p", description);
        hint.id = input.id + "-hint";
        input.setAttribute("aria-describedby", hint.id);
        caption.append(hint);
      }
      if (type === "select") {
        for (const choice of field.options) {
          const option = element("option", choice);
          option.value = choice;
          input.append(option);
        }
      } else if (type === "checkbox" || type === "text") input.type = type;
      else throw new TypeError("Unknown preference type.");
      if (type !== "checkbox") input.className = "cui-input";
      const key = type === "checkbox" ? "checked" : "value";
      function set(next) {
        if (typeof next !== typeof input[key] ||
            (type === "select" && !field.options.includes(next)) ||
            (type === "text" && /[\r\n]/.test(next))) {
          throw new TypeError("Invalid value for " + name + ".");
        }
        input[key] = next;
      }
      set(value);
      fields.set(name, { get: () => input[key], set });
      input.addEventListener(type === "text" ? "input" : "change", () => onChange?.(name, input[key]), { signal });
      row.append(caption, input);
      section.append(row);
    }

    function select(id, notify = true) {
      const next = sections.get(id);
      if (signal.aborted || !next) return false;
      if (current === id) return true;
      const previous = sections.get(current);
      const focus = previous?.section.contains(document.activeElement);
      if (previous) {
        previous.section.hidden = true;
        previous.button.setAttribute("aria-pressed", "false");
      }
      current = id;
      next.button.setAttribute("aria-pressed", "true");
      next.section.hidden = false;
      if (focus) next.button.focus();
      if (notify) onSelect?.(id);
      return true;
    }
    for (const group of groups) {
      const { id, label } = group;
      if (!id || sections.has(id)) throw new Error("Each preference group needs a unique ID.");
      const button = element("button", label), section = element("div");
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      section.id = "cui-preferences-" + ++sequence;
      section.hidden = true;
      section.setAttribute("role", "group");
      section.setAttribute("aria-label", label);
      button.setAttribute("aria-controls", section.id);
      button.addEventListener("click", () => select(id), { signal });
      section.append(element("strong", label));
      for (const field of group.fields) addField(section, field);
      sections.set(id, { button, section });
      menu.append(button);
      body.append(section);
    }
    if (!select(selected, false)) throw new Error("Expected a valid preference group.");
    host.replaceChildren(root);
    return {
      get selected() { return current; },
      get values() { return Object.fromEntries(Array.from(fields, ([name, field]) => [name, field.get()])); },
      set(name, value) {
        if (signal.aborted || !fields.has(name)) return false;
        fields.get(name).set(value);
        return true;
      },
      select: id => select(id),
      destroy() { events.abort(); root.remove(); fields.clear(); sections.clear(); }
    };
  };
})();
