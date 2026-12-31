(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryTreeSelect = function CapillaryTreeSelect(host, options = {}) {
    const { label = "Location", nodes = [], required, onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-label cui-tree-select";
    const caption = doc.createElement("label");
    caption.textContent = label + (required ? " (required)" : "");
    const input = doc.createElement("input");
    caption.htmlFor = input.id = "cui-tree-select-" + ++sequence;
    input.className = "cui-input";
    input.autocomplete = "off";
    input.placeholder = options.placeholder ?? "Choose a location…";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-haspopup", "tree");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-readonly", "true");
    input.inputMode = "none";
    input.required = !!required;
    const field = input;
    const entry = doc.createElement("input");
    entry.type = "hidden";
    entry.name = options.name ?? "";
    const popup = doc.createElement("div");
    popup.id = input.id + "-tree";
    popup.setAttribute("role", "tree");
    popup.setAttribute("aria-label", label);
    popup.setAttribute("popover", "manual");
    popup.hidden = true;
    input.setAttribute("aria-controls", popup.id);
    root.append(caption, input, entry, popup);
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
    const parents = new Map();
    const byId = new Map();
    function index(group, parent) {
      for (const node of group) {
        if (!node.id || byId.has(node.id)) throw new Error("Each tree node needs a unique nonempty id.");
        byId.set(node.id, node);
        parents.set(node.id, parent);
        if (node.children) index(node.children, node.id);
      }
    }
    index(nodes);
    const initial = options.value ?? "";
    const defaults = new Set(options.expanded);
    let expanded = new Set(defaults), active = -1, rows = [];
    function close() {
      hide();
      rows = [];
      active = -1;
      popup.replaceChildren();
    }
    function set(id) {
      const node = byId.get(id);
      if (id && (!node || node.disabled)) throw new RangeError("Unknown or disabled tree node.");
      close();
      entry.value = id;
      input.value = node?.label ?? "";
    }
    function choose(id) {
      if (byId.get(id)?.disabled) return;
      const changed = entry.value !== id;
      set(id);
      if (changed) onChange?.(id);
    }
    function highlight(index) {
      if (!rows.length) return;
      rows[active]?.removeAttribute("data-active");
      active = Math.max(0, Math.min(index, rows.length - 1));
      const row = rows[active];
      row.setAttribute("data-active", "");
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    }
    function render(id, last = false) {
      rows = [];
      popup.replaceChildren();
      function visit(group, level) {
        group.forEach((node, i) => {
          const row = doc.createElement("div");
          row.className = "cui-option";
          row.id = popup.id + "-" + rows.length;
          row.dataset.id = node.id;
          row.setAttribute("role", "treeitem");
          row.setAttribute("aria-level", level);
          row.setAttribute("aria-posinset", i + 1);
          row.setAttribute("aria-setsize", group.length);
          row.setAttribute("aria-selected", String(entry.value === node.id));
          if (node.disabled) row.setAttribute("aria-disabled", "true");
          row.style.paddingInlineStart = "min(" + (level - 1) * 16 + "px, 40%)";
          const arrow = doc.createElement("span");
          arrow.className = "cui-arrow";
          arrow.setAttribute("aria-hidden", "true");
          if (node.children?.length) {
            arrow.classList.add("cui-branch");
            row.setAttribute("aria-expanded", String(expanded.has(node.id)));
          }
          row.append(arrow, node.label);
          rows.push(row);
          popup.append(row);
          if (node.children?.length && expanded.has(node.id)) visit(node.children, level + 1);
        });
      }
      visit(nodes, 1);
      show();
      highlight(last ? rows.length - 1 : rows.findIndex(row => row.dataset.id === id));
    }
    function open(last = false) {
      if (signal.aborted || input.disabled || !root.isConnected || !nodes.length) return;
      // Reveal the selection even if its path was collapsed.
      for (let id = parents.get(entry.value); id; id = parents.get(id)) expanded.add(id);
      render(entry.value, last && !entry.value);
    }
    function toggle(id) {
      if (!expanded.delete(id)) expanded.add(id);
      render(id);
    }

    set(initial);
    input.defaultValue = input.value;
    input.disabled = entry.disabled = !!options.disabled;
    host.replaceChildren(root);
    popup.addEventListener("mousedown", event => event.preventDefault(), { signal });
    popup.addEventListener("click", event => {
      const row = event.target.closest("[role=treeitem]");
      if (!row) return;
      if (event.target.closest(".cui-branch")) toggle(row.dataset.id);
      else choose(row.dataset.id);
    }, { signal });
    // Keep native required validation while accepting only choices from the tree.
    input.addEventListener("beforeinput", event => event.preventDefault(), { signal });
    input.addEventListener("input", () => { input.value = byId.get(entry.value)?.label ?? ""; }, { signal });
    input.addEventListener("click", () => popup.hidden ? open() : close(), { signal });
    input.addEventListener("blur", close, { signal });
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      const { key } = event;
      if (key === "Delete" || key === "Backspace") choose("");
      else if (popup.hidden) {
        if (!["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) return;
        open(key === "ArrowUp");
      } else {
        const id = rows[active].dataset.id;
        if (key === "ArrowDown" || key === "ArrowUp") highlight(active + (key === "ArrowDown" ? 1 : -1));
        else if (key === "Home" || key === "End") highlight(key === "Home" ? 0 : rows.length - 1);
        else if (key === "ArrowRight") {
          if (byId.get(id).children?.length) {
            if (expanded.has(id)) highlight(active + 1);
            else toggle(id);
          }
        } else if (key === "ArrowLeft") {
          if (expanded.has(id)) toggle(id);
          else if (parents.get(id)) highlight(rows.findIndex(row => row.dataset.id === parents.get(id)));
        } else if (key === "Enter" || key === " ") choose(id);
        else if (key === "Escape") {
          close();
          event.stopPropagation();
        } else return;
      }
      event.preventDefault();
    }, { signal });
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (signal.aborted || event.defaultPrevented) return;
      expanded = new Set(defaults);
      set(initial);
    }), { signal });
    return {
      element: input,
      get value() { return entry.value; },
      set,
      setDisabled(next) { close(); input.disabled = entry.disabled = next; },
      focus() { input.focus(); },
      destroy() { events.abort(); close(); root.remove(); },
    };
  };
})();
