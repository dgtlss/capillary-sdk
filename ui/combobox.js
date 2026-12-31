(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryCombobox = function CapillaryCombobox(host, options) {
    const { label, placeholder = "Select…", onChange } = options;
    const id = "cui-combo-" + ++sequence;
    const root = document.createElement("div");
    root.className = "cui-label cui-combobox";
    const title = document.createElement("label");
    title.htmlFor = id;
    title.textContent = label;
    const input = document.createElement("input");
    input.id = id;
    input.className = "cui-input";
    input.placeholder = placeholder;
    input.autocomplete = "off";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-autocomplete", "list");

    const popup = document.createElement("div");
    popup.className = "cui-combo-popup";
    popup.setAttribute("popover", "manual");
    popup.hidden = true;
    const list = document.createElement("div");
    list.id = id + "-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", label);
    input.setAttribute("aria-controls", list.id);
    const empty = document.createElement("div");
    empty.className = "cui-empty";
    empty.setAttribute("role", "status");
    popup.append(list, empty);
    root.append(title, input, popup);

    let items, selected, listeners, active = -1, destroyed = false;
    let enabled = [];
    function close() {
      input.value = selected?.label ?? "";
      if (popup.hidden) return;
      listeners.abort();
      popup.hidePopover?.();
      popup.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      list.replaceChildren();
      enabled = [];
    }
    function select(id) {
      if (destroyed) return false;
      const item = items.find(item => item.id === id && !item.disabled);
      if (!item) return false;
      const changed = selected?.id !== id;
      selected = item;
      close();
      if (document.activeElement === input) input.select();
      if (changed) onChange?.(id);
      return true;
    }
    function set(next, id) {
      if (destroyed) return;
      if (new Set(next.map(item => item.id)).size !== next.length) throw new Error("Each item needs a unique id.");
      items = next;
      selected = items.find(item => item.id === id && !item.disabled);
      close();
    }
    function position() {
      const rect = input.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const below = clientHeight - rect.bottom - 10;
      const above = rect.top - 10;
      popup.style.width = rect.width + "px";
      popup.style.left = Math.max(6, Math.min(rect.left, clientWidth - popup.offsetWidth - 6)) + "px";
      popup.style.maxHeight = "";
      const flip = popup.offsetHeight > below && above > below;
      popup.style.maxHeight = Math.min(280, Math.max(0, flip ? above : below)) + "px";
      popup.style.top = (flip ? rect.top - 4 - popup.offsetHeight : rect.bottom + 4) + "px";
    }
    function highlight(index) {
      if (!enabled.length) return;
      enabled[active]?.row.setAttribute("aria-selected", "false");
      active = (index + enabled.length) % enabled.length;
      const { row } = enabled[active];
      row.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    }
    function open(query = "", last = false) {
      if (destroyed || !host.isConnected) return;
      const words = query.trim().toLowerCase().split(/\s+/);
      input.removeAttribute("aria-activedescendant");
      enabled = [];
      active = -1;
      list.replaceChildren();
      items.forEach((item, index) => {
        const text = (item.label + " " + (item.keywords || "")).toLowerCase();
        if (!words.every(word => text.includes(word))) return;
        const row = document.createElement("div");
        row.className = "cui-option";
        row.id = id + "-" + index;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");
        row.textContent = item.label;
        if (item.disabled) row.setAttribute("aria-disabled", "true");
        else {
          enabled.push({ item, row });
          row.onclick = () => select(item.id);
        }
        list.append(row);
      });
      empty.hidden = list.childElementCount > 0;
      empty.textContent = empty.hidden ? "" : "No matches";
      if (popup.hidden) {
        popup.hidden = false;
        popup.showPopover?.();
        input.setAttribute("aria-expanded", "true");
        listeners = new AbortController();
        const capture = { capture: true, signal: listeners.signal };
        document.addEventListener("scroll", event => {
          if (!popup.contains(event.target)) position();
        }, capture);
        window.addEventListener("resize", position, capture);
        document.addEventListener("pointerdown", event => {
          if (!root.contains(event.target)) close();
        }, capture);
      }
      position();
      list.scrollTop = 0;
      const index = query ? -1 : enabled.findIndex(entry => entry.item === selected);
      highlight(index >= 0 ? index : last ? -1 : 0);
    }

    popup.onmousedown = event => event.preventDefault();
    input.onblur = close;
    input.onclick = () => {
      if (popup.hidden) {
        input.select();
        open();
      }
    };
    input.onfocus = () => input.select();
    input.oninput = () => open(input.value);
    input.onkeydown = event => {
      if (event.isComposing) return;
      const { key } = event;
      if (key === "ArrowDown" || key === "ArrowUp") {
        if (popup.hidden) open("", key === "ArrowUp");
        else highlight(active + (key === "ArrowDown" ? 1 : -1));
      } else if (popup.hidden) return;
      else if (key === "Enter") {
        if (enabled[active]) select(enabled[active].item.id);
      } else if (key === "Escape") {
        close();
        input.select();
        event.stopPropagation();
      } else if (key === "Home" || key === "End") highlight(key === "Home" ? 0 : -1);
      else return;
      event.preventDefault();
    };

    set(options.items, options.value);
    host.replaceChildren(root);
    return {
      get value() { return selected?.id; },
      select,
      set(next) { set(next, selected?.id); },
      destroy() {
        destroyed = true;
        close();
        root.remove();
      },
    };
  };
})();
