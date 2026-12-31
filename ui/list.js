(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryList = function CapillaryList(host, options) {
    const { label, items, ordered, empty = "No items", value, onChange } = options;
    const doc = host.ownerDocument;
    const name = "cui-list-" + ++sequence;
    const list = doc.createElement(ordered ? "ol" : "ul");
    list.className = "cui-list";
    list.setAttribute("aria-label", label);
    const message = doc.createElement("p");
    message.className = "cui-list-empty";
    message.setAttribute("role", "status");
    let controls = new Map(), destroyed = false;

    // Keep the private radio group name out of submitted form data.
    const form = host.closest("form");
    function omitPrivateName(event) {
      if (event.target === form) event.formData.delete(name);
    }
    if (onChange) {
      list.classList.add("cui-list-selectable");
      // Keep list semantics in WebKit when hiding unordered markers.
      list.setAttribute("role", "list");
      list.onchange = event => {
        const input = event.target;
        if (controls.get(input.value) === input && input.checked && !input.disabled) onChange(input.value);
      };
    }

    function render(next, selected) {
      const fragment = doc.createDocumentFragment();
      const radios = new Map();
      const ids = new Set();
      for (const { id, label, detail, disabled } of next) {
        if (typeof id !== "string" || !id || ids.has(id)) throw new TypeError("Each item needs a unique ID.");
        ids.add(id);
        const row = doc.createElement("li");
        const content = doc.createElement(onChange ? "label" : "div");
        const text = doc.createElement("span");
        text.textContent = label;
        if (disabled) row.className = "cui-list-disabled";
        let input;
        if (onChange) {
          input = doc.createElement("input");
          input.type = "radio";
          input.name = name;
          input.value = id;
          input.disabled = !!disabled;
          input.defaultChecked = !disabled && selected === id;
          content.append(input);
          radios.set(id, input);
        }
        if (detail) {
          const description = doc.createElement("span");
          description.className = "cui-list-detail";
          description.textContent = detail;
          text.append(description);
          if (input) {
            description.id = name + "-detail-" + radios.size;
            input.setAttribute("aria-label", label);
            input.setAttribute("aria-describedby", description.id);
          }
        }
        content.append(text);
        row.append(content);
        fragment.append(row);
      }

      const focused = list.querySelector("input:focus");
      controls = radios;
      list.replaceChildren(fragment);
      list.hidden = !next.length;
      message.hidden = !!next.length;
      message.textContent = next.length ? "" : empty;
      if (focused) {
        const previous = radios.get(focused.value);
        const target = previous && !previous.disabled ? previous : list.querySelector(":checked, :enabled");
        target?.focus();
      }
    }

    function current() {
      return list.querySelector(":checked")?.value;
    }

    function select(id) {
      const input = controls.get(id);
      if (!input || input.disabled) return false;
      if (!input.checked) {
        input.checked = true;
        if (list.matches(":focus-within")) input.focus();
        onChange(id);
      }
      return true;
    }

    render(items, value);
    host.replaceChildren(list, message);
    if (onChange) form?.addEventListener("formdata", omitPrivateName);
    return {
      get value() { return current(); },
      set(next) {
        if (!destroyed) render(next, current());
      },
      select,
      destroy() {
        destroyed = true;
        form?.removeEventListener("formdata", omitPrivateName);
        list.onchange = null;
        controls.clear();
        list.replaceChildren();
        list.remove();
        message.remove();
      },
    };
  };
})();
