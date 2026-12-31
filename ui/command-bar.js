(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryCommandBar = function CapillaryCommandBar(host, options) {
    const { label = "Commands", placeholder = "Find a command…", commands } = options;
    const events = new AbortController();
    const { signal } = events;
    const root = document.createElement("div");
    root.className = "cui-command-bar";
    const input = document.createElement("input");
    input.className = "cui-input";
    input.placeholder = placeholder;
    input.autocomplete = "off";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-label", label);
    input.setAttribute("aria-autocomplete", "list");
    const list = document.createElement("div");
    list.id = "cui-commands-" + ++sequence;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", label);
    input.setAttribute("aria-controls", list.id);
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    root.append(input, list, status);
    let items = commands, matches = [], index = -1;

    function highlight(next) {
      list.children[index]?.setAttribute("aria-selected", "false");
      index = next;
      const row = list.children[index];
      if (!row) return input.removeAttribute("aria-activedescendant");
      row.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", row.id);
      const top = row.offsetTop;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + row.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = top + row.offsetHeight - list.clientHeight;
    }
    function search(query) {
      if (signal.aborted) return;
      if (input.value !== query) input.value = query;
      const words = query.toLowerCase().trim().split(/\s+/);
      matches = items.filter(item => {
        const text = (item.label + " " + (item.keywords ?? "")).toLowerCase();
        return words.every(word => text.includes(word));
      });
      const fragment = document.createDocumentFragment();
      matches.forEach((item, i) => {
        const row = document.createElement("div");
        row.id = list.id + "-" + i;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");
        if (item.disabled) row.setAttribute("aria-disabled", "true");
        const name = document.createElement("span");
        name.textContent = item.label;
        row.append(name);
        if (item.hint) {
          const hint = document.createElement("kbd");
          hint.textContent = item.hint;
          row.append(hint);
        }
        fragment.append(row);
      });
      list.replaceChildren(fragment);
      list.scrollTop = 0;
      list.hidden = !matches.length;
      input.setAttribute("aria-expanded", String(!list.hidden));
      status.textContent = matches.length ? "" : "No matching commands";
      highlight(matches.findIndex(item => !item.disabled));
    }
    function run(i) {
      const item = matches[i];
      if (!item || item.disabled) return;
      highlight(i);
      input.focus();
      status.textContent = "Selected " + item.label;
      item.run();
    }
    list.addEventListener("mousedown", e => e.preventDefault(), { signal });
    list.addEventListener("click", e => {
      const row = e.target.closest('[role="option"]');
      if (row) run([...list.children].indexOf(row));
    }, { signal });
    input.addEventListener("input", () => search(input.value), { signal });
    input.addEventListener("keydown", e => {
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "Escape" && input.value) {
        e.preventDefault();
        e.stopPropagation();
        search("");
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) run(index);
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        if (index < 0) return;
        const step = e.key === "ArrowUp" ? -1 : 1;
        let next = index;
        do {
          next = (next + step + matches.length) % matches.length;
        } while (matches[next].disabled && next !== index);
        highlight(next);
      }
    }, { signal });
    host.replaceChildren(root);
    search("");
    return {
      get query() { return input.value; },
      get selected() { return matches[index]; },
      focus() { if (!signal.aborted) input.focus(); },
      search,
      set(next) { items = next; search(input.value); },
      destroy() { events.abort(); root.remove(); list.replaceChildren(); }
    };
  };
})();
