(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryMultiSelect = function CapillaryMultiSelect(host, options = {}) {
    const { label = "Choose items", name, required, onChange } = options;
    const items = new Map();
    for (const choice of options.items ?? []) {
      const item = typeof choice === "string" ? { id: choice, label: choice } : choice;
      if (items.has(item.id)) throw new Error("Each choice needs a unique id.");
      items.set(item.id, item);
    }
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-label cui-multi-select";
    const caption = doc.createElement("label");
    caption.textContent = label + (required ? " (required)" : "");
    const field = doc.createElement("div");
    field.className = "cui-input";
    const chips = doc.createElement("span");
    const input = doc.createElement("input");
    caption.htmlFor = input.id = "cui-multi-select-" + ++sequence;
    input.placeholder = options.placeholder ?? "Search…";
    input.autocomplete = "off";
    input.disabled = !!options.disabled;
    if (required) input.setAttribute("aria-required", "true");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-autocomplete", "list");
    const popup = doc.createElement("div");
    popup.setAttribute("popover", "manual");
    popup.hidden = true;
    const list = doc.createElement("div");
    list.id = input.id + "-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", label);
    input.setAttribute("aria-controls", list.id);
    const empty = doc.createElement("div");
    empty.className = "cui-empty";
    empty.setAttribute("role", "status");
    popup.append(list, empty);
    list.setAttribute("aria-multiselectable", "true");
    const status = doc.createElement("span");
    status.className = "cui-sr-only";
    status.setAttribute("role", "status");
    field.append(chips, input);
    root.append(caption, field, popup, status);
    const events = new AbortController();
    const { signal } = events;

    let listeners;
    function position() {
      const rect = field.getBoundingClientRect();
      const { clientWidth, clientHeight } = doc.documentElement;
      const above = rect.top - 10, below = clientHeight - rect.bottom - 10;
      popup.style.width = rect.width + "px";
      popup.style.left = Math.max(6, Math.min(rect.left, clientWidth - popup.offsetWidth - 6)) + "px";
      popup.style.maxHeight = "";
      const flip = popup.offsetHeight > below && above > below;
      popup.style.maxHeight = Math.max(0, Math.min(280, flip ? above : below)) + "px";
      popup.style.top = (flip ? rect.top - 4 - popup.offsetHeight : rect.bottom + 4) + "px";
    }
    function show() {
      if (popup.hidden) {
        popup.hidden = false;
        popup.showPopover?.();
        input.setAttribute("aria-expanded", "true");
        listeners = new AbortController();
        const capture = { capture: true, signal: listeners.signal };
        doc.defaultView.addEventListener("resize", position, capture);
        doc.addEventListener("scroll", event => {
          if (!popup.contains(event.target)) position();
        }, capture);
        doc.addEventListener("pointerdown", event => {
          if (!root.contains(event.target)) close();
        }, capture);
      }
      position();
    }
    function hide() {
      if (popup.hidden) return;
      listeners.abort();
      popup.hidePopover?.();
      popup.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
    const initial = [...(options.value ?? [])];
    let selected, enabled = [], active = -1;
    function render() {
      chips.replaceChildren();
      for (const id of selected) {
        const button = doc.createElement("button");
        button.type = "button";
        button.disabled = input.disabled;
        button.dataset.id = id;
        button.textContent = items.get(id).label;
        button.setAttribute("aria-label", "Remove " + button.textContent);
        chips.append(button);
        if (name) {
          const entry = doc.createElement("input");
          entry.type = "hidden";
          entry.name = name;
          entry.value = id;
          entry.disabled = input.disabled;
          chips.append(entry);
        }
      }
      input.setCustomValidity(required && !selected.size ? "Select at least one item." : "");
    }
    function close() {
      hide();
      input.value = "";
      list.replaceChildren();
      enabled = [];
      active = -1;
    }
    function set(values) {
      const next = new Set(values);
      for (const id of next) {
        if (!items.has(id) || items.get(id).disabled) throw new RangeError("Unknown or disabled choice.");
      }
      selected = next;
      close();
      status.textContent = "";
      render();
    }
    function highlight(index) {
      if (!enabled.length) return;
      enabled[active]?.removeAttribute("data-active");
      active = (index + enabled.length) % enabled.length;
      const row = enabled[active];
      row.setAttribute("data-active", "");
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    }
    function open(last = false, keep) {
      if (signal.aborted || input.disabled || !root.isConnected) return;
      enabled = [];
      active = -1;
      list.replaceChildren();
      input.removeAttribute("aria-activedescendant");
      const words = input.value.toLowerCase().trim().split(/\s+/);
      for (const [id, item] of items) {
        const text = (item.label + " " + (item.keywords ?? "")).toLowerCase();
        if (!words.every(word => text.includes(word))) continue;
        const row = doc.createElement("div");
        row.className = "cui-option";
        row.textContent = item.label;
        row.dataset.id = id;
        row.id = list.id + "-" + list.childElementCount;
        row.setAttribute("role", "option");
        row.setAttribute("aria-label", item.label);
        row.setAttribute("aria-selected", String(selected.has(id)));
        if (item.disabled) row.setAttribute("aria-disabled", "true");
        else enabled.push(row);
        list.append(row);
      }
      empty.hidden = !!list.childElementCount;
      empty.textContent = empty.hidden ? "" : "No matches";
      show();
      const index = enabled.findIndex(row => row.dataset.id === keep);
      highlight(index >= 0 ? index : last ? -1 : 0);
    }
    function toggle(id) {
      const removing = selected.delete(id);
      if (!removing) selected.add(id);
      render();
      input.focus();
      input.value = "";
      if (!popup.hidden) open(false, id);
      status.textContent = (removing ? "Removed " : "Selected ") + items.get(id).label;
      onChange?.([...selected]);
    }

    set(initial);
    host.replaceChildren(root);
    popup.addEventListener("mousedown", event => event.preventDefault(), { signal });
    list.addEventListener("click", event => {
      const row = event.target.closest("[role=option]");
      if (row && !row.hasAttribute("aria-disabled")) toggle(row.dataset.id);
    }, { signal });
    field.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (button && chips.contains(button)) toggle(button.dataset.id);
      else {
        input.focus();
        if (popup.hidden) open();
      }
    }, { signal });
    input.addEventListener("blur", close, { signal });
    input.addEventListener("input", () => open(), { signal });
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      const { key } = event;
      if (key === "Backspace" && !input.value && selected.size) toggle([...selected].at(-1));
      else if (key === "ArrowDown" || key === "ArrowUp") {
        if (popup.hidden) open(key === "ArrowUp");
        else highlight(active + (key === "ArrowDown" ? 1 : -1));
      } else if (popup.hidden) return;
      else if (key === "Enter") {
        if (enabled[active]) toggle(enabled[active].dataset.id);
      } else if (key === "Escape") {
        close();
        event.stopPropagation();
      } else if (!input.value && (key === "Home" || key === "End")) highlight(key === "Home" ? 0 : -1);
      else return;
      event.preventDefault();
    }, { signal });
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (!signal.aborted && !event.defaultPrevented) set(initial);
    }), { signal });
    return {
      element: input,
      get value() { return [...selected]; },
      set,
      setDisabled(next) { close(); input.disabled = next; render(); },
      focus() { input.focus(); },
      destroy() { events.abort(); close(); root.remove(); },
    };
  };
})();
