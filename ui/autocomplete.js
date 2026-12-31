(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryAutocomplete = function CapillaryAutocomplete(host, options = {}) {
    const { label = "Search", items = [], onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-label cui-autocomplete";
    const caption = doc.createElement("label");
    caption.textContent = label + (options.required ? " (required)" : "");
    const input = doc.createElement("input");
    caption.htmlFor = input.id = "cui-autocomplete-" + ++sequence;
    input.className = "cui-input";
    input.name = options.name ?? "";
    input.required = !!options.required;
    input.disabled = !!options.disabled;
    input.defaultValue = options.value ?? "";
    input.placeholder = options.placeholder ?? "Type or choose…";
    input.autocomplete = "off";
    const field = input;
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
    root.append(caption, input, popup);
    host.replaceChildren(root);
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
    let active = -1;
    function close() {
      hide();
      active = -1;
      list.replaceChildren();
    }
    function highlight(index) {
      const rows = list.children;
      if (!rows.length) return;
      rows[active]?.removeAttribute("data-active");
      rows[active]?.setAttribute("aria-selected", "false");
      active = (index + rows.length) % rows.length;
      const row = rows[active];
      row.setAttribute("data-active", "");
      row.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    }
    function open() {
      if (signal.aborted || input.disabled || !root.isConnected) return;
      active = -1;
      list.replaceChildren();
      input.removeAttribute("aria-activedescendant");
      const query = input.value.toLowerCase().trim();
      for (const item of items) {
        if (!item.toLowerCase().includes(query)) continue;
        const row = doc.createElement("div");
        row.className = "cui-option";
        row.textContent = item;
        row.id = list.id + "-" + list.childElementCount;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");
        list.append(row);
      }
      empty.hidden = !!list.childElementCount;
      empty.textContent = empty.hidden ? "" : "No suggestions";
      show();
      popup.scrollTop = 0;
    }
    function choose(row) {
      const changed = row.textContent !== input.value;
      input.value = row.textContent;
      close();
      if (changed) onChange?.(input.value);
    }
    popup.addEventListener("mousedown", event => event.preventDefault(), { signal });
    list.addEventListener("click", event => {
      const row = event.target.closest("[role=option]");
      if (row) choose(row);
    }, { signal });
    input.addEventListener("click", open, { signal });
    input.addEventListener("blur", close, { signal });
    input.addEventListener("input", event => {
      if (event.isComposing) return;
      open();
      onChange?.(input.value);
    }, { signal });
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      const { key } = event;
      if (key === "ArrowDown" || key === "ArrowUp") {
        if (popup.hidden) open();
        highlight(key === "ArrowDown" ? active + 1 : active < 0 ? -1 : active - 1);
      } else if (popup.hidden) return;
      else if (key === "Escape") {
        close();
        event.stopPropagation();
      } else if (key === "Enter") {
        // Unhighlighted suggestions must never replace free text on submit.
        if (active < 0) return close();
        choose(list.children[active]);
      } else return;
      event.preventDefault();
    }, { signal });
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (!signal.aborted && !event.defaultPrevented) close();
    }), { signal });
    return {
      element: input,
      get value() { return input.value; },
      set(value) { close(); input.value = value; },
      setDisabled(next) { close(); input.disabled = next; },
      focus() { input.focus(); },
      destroy() { events.abort(); close(); root.remove(); },
    };
  };
})();
