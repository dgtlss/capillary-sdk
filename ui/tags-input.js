(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryTagsInput = function CapillaryTagsInput(host, options = {}) {
    const { label = "Tags", name, required, placeholder = "Add a tag…", onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-label cui-tags-input";
    const caption = doc.createElement("label");
    caption.textContent = label + (required ? " (required)" : "");
    const field = doc.createElement("div");
    field.className = "cui-input";
    const chips = doc.createElement("span");
    const input = doc.createElement("input");
    caption.htmlFor = input.id = "cui-tags-input-" + ++sequence;
    input.placeholder = placeholder;
    input.autocomplete = "off";
    input.disabled = !!options.disabled;
    if (required) input.setAttribute("aria-required", "true");
    const hint = doc.createElement("span");
    hint.className = "cui-sr-only";
    hint.id = input.id + "-hint";
    hint.textContent = "Press Enter or comma to add a tag. Backspace removes the last tag when empty.";
    input.setAttribute("aria-describedby", hint.id);
    const status = doc.createElement("span");
    status.className = "cui-sr-only";
    status.setAttribute("role", "status");
    field.append(chips, input);
    root.append(caption, field, hint, status);

    function normalize(values) {
      return [...new Set(values.map(tag => tag.trim()).filter(Boolean))];
    }
    const initial = normalize(options.value ?? []);
    let tags = initial;
    function render() {
      chips.replaceChildren();
      tags.forEach((tag, index) => {
        const button = doc.createElement("button");
        button.type = "button";
        button.textContent = tag;
        button.dataset.index = index;
        button.disabled = input.disabled;
        button.setAttribute("aria-label", "Remove " + tag);
        chips.append(button);
        if (name) {
          const entry = doc.createElement("input");
          entry.type = "hidden";
          entry.name = name;
          entry.value = tag;
          entry.disabled = input.disabled;
          chips.append(entry);
        }
      });
      input.setCustomValidity(required && !tags.length ? "Add at least one tag." : "");
    }
    function set(next) {
      tags = normalize(next);
      input.value = status.textContent = "";
      render();
    }
    function add(text) {
      const next = normalize([...tags, ...text.split(/[,\r\n]+/)]);
      const added = next.slice(tags.length);
      input.value = "";
      if (!added.length) {
        if (text.trim()) status.textContent = "Tag already added.";
        return;
      }
      tags = next;
      render();
      status.textContent = "Added " + added.join(", ");
      onChange?.([...tags]);
    }
    function remove(index) {
      status.textContent = "Removed " + tags[index];
      tags = tags.filter((_, i) => i !== index);
      render();
      input.focus();
      onChange?.([...tags]);
    }

    render();
    host.replaceChildren(root);
    const events = new AbortController();
    const { signal } = events;
    field.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (button && chips.contains(button)) remove(Number(button.dataset.index));
      else input.focus();
    }, { signal });
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "," || (event.key === "Enter" && input.value)) {
        event.preventDefault();
        add(input.value);
      } else if (event.key === "Backspace" && !input.value && tags.length) {
        event.preventDefault();
        remove(tags.length - 1);
      } else if (event.key === "Escape" && input.value) {
        input.value = "";
        event.preventDefault();
        event.stopPropagation();
      }
    }, { signal });
    input.addEventListener("paste", event => {
      const text = event.clipboardData?.getData("text/plain");
      if (!text || !/[,\r\n]/.test(text)) return;
      event.preventDefault();
      add(input.value.slice(0, input.selectionStart) + text + input.value.slice(input.selectionEnd));
    }, { signal });
    input.addEventListener("input", event => {
      if (!event.isComposing && input.value.includes(",")) add(input.value);
    }, { signal });
    input.addEventListener("blur", event => {
      if (input.value && !input.disabled && !chips.contains(event.relatedTarget)) add(input.value);
    }, { signal });
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (!signal.aborted && !event.defaultPrevented) set(initial);
    }), { signal });
    return {
      element: input,
      get value() { return [...tags]; },
      set,
      setDisabled(next) { input.disabled = next; render(); },
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
