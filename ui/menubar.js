(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryMenubar = function CapillaryMenubar(host, options) {
    const { label } = options;
    const doc = host.ownerDocument;
    const view = doc.defaultView;
    const root = doc.createElement("div");
    root.className = "cui-menubar";
    root.setAttribute("role", "menubar");
    root.setAttribute("aria-label", label);
    const events = new AbortController();
    const { signal } = events;
    const menus = new Map();
    let active, current, listeners;

    function rove(entry) {
      if (current) current.button.tabIndex = -1;
      current = entry;
      entry.button.tabIndex = 0;
    }
    function close(restore = true) {
      if (!active) return;
      const { button, menu } = active;
      active = undefined;
      listeners.abort();
      button.setAttribute("aria-expanded", "false");
      menu.hidePopover?.();
      menu.hidden = true;
      if (restore) button.focus({ preventScroll: true });
    }
    function show(entry, last = false) {
      if (!entry || !root.isConnected || signal.aborted) return false;
      const { menu, button, rows } = entry;
      close(false);
      rove(entry);
      active = entry;
      menu.hidden = false;
      menu.showPopover?.();
      button.setAttribute("aria-expanded", "true");
      const rect = button.getBoundingClientRect();
      const x = view.getComputedStyle(root).direction === "rtl" ? rect.right - menu.offsetWidth : rect.left;
      const right = doc.documentElement.clientWidth - menu.offsetWidth - 6;
      const bottom = doc.documentElement.clientHeight - menu.offsetHeight - 6;
      const above = rect.top - menu.offsetHeight - 4;
      menu.style.left = Math.max(6, Math.min(x, right)) + "px";
      menu.style.top = Math.max(6, rect.bottom + 4 <= bottom ? rect.bottom + 4 : above >= 6 ? above : bottom) + "px";
      (rows.at(last ? -1 : 0) || menu).focus();

      listeners = new AbortController();
      const capture = { capture: true, signal: listeners.signal };
      function outside(event) {
        if (!event.composedPath().includes(root)) close(false);
      }
      doc.addEventListener("pointerdown", outside, capture);
      doc.addEventListener("focusin", outside, capture);
      doc.addEventListener("scroll", event => {
        if (!event.composedPath().includes(menu)) close();
      }, capture);
      view.addEventListener("resize", () => close(), capture);
      view.addEventListener("blur", () => close(), { signal: listeners.signal });
      return true;
    }

    for (const { id, label, items } of options.items) {
      if (!id || menus.has(id)) throw new Error("Each application menu needs a unique ID.");
      const group = doc.createElement("div");
      group.setAttribute("role", "none");
      const button = doc.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.textContent = label;
      button.id = "cui-menubar-" + ++sequence;
      button.setAttribute("role", "menuitem");
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      const menu = doc.createElement("div");
      menu.id = button.id + "-menu";
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-labelledby", button.id);
      menu.setAttribute("popover", "manual");
      menu.hidden = true;
      menu.tabIndex = -1;
      button.setAttribute("aria-controls", menu.id);
      const rows = [];
      const entry = { id, button, menu, rows };
      menus.set(id, entry);
      if (!current) rove(entry);
      button.addEventListener("focus", () => rove(entry), { signal });
      button.addEventListener("click", () => active === entry ? close() : show(entry), { signal });
      for (const item of items) {
        const row = doc.createElement("button");
        row.type = "button";
        row.tabIndex = -1;
        row.textContent = item.label;
        row.disabled = !!item.disabled;
        const toggle = item.checked !== undefined;
        row.setAttribute("role", toggle ? "menuitemcheckbox" : "menuitem");
        if (toggle) row.setAttribute("aria-checked", String(item.checked));
        if (item.hint) {
          const hint = doc.createElement("kbd");
          hint.className = "cui-hint";
          hint.textContent = item.hint;
          row.append(hint);
        }
        if (!row.disabled) {
          rows.push(row);
          row.addEventListener("click", () => {
            if (active !== entry) return;
            close();
            if (toggle) {
              const checked = row.getAttribute("aria-checked") !== "true";
              row.setAttribute("aria-checked", String(checked));
              item.run?.(checked);
            } else item.run?.();
          }, { signal });
        }
        menu.append(row);
      }
      group.append(button, menu);
      root.append(group);
    }

    root.addEventListener("keydown", event => {
      const { key } = event;
      if (key === "Tab") return close();
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const inMenu = active?.menu.contains(event.target);
      const entries = [...menus.values()];
      const index = entries.indexOf(active || current);
      const horizontal = key === "ArrowLeft" || key === "ArrowRight";
      if (key === "Escape" && active) close();
      else if (horizontal || (!inMenu && (key === "Home" || key === "End"))) {
        const step = view.getComputedStyle(root).direction === "rtl" ? -1 : 1;
        const moves = { ArrowLeft: index - step, ArrowRight: index + step, Home: 0, End: entries.length - 1 };
        const next = entries[(moves[key] + entries.length) % entries.length];
        if (active) show(next);
        else next.button.focus();
      } else if (!inMenu && (key === "ArrowDown" || key === "ArrowUp")) show(current, key === "ArrowUp");
      else if (inMenu && ["Home", "End", "ArrowUp", "ArrowDown"].includes(key)) {
        const { rows } = active;
        const i = rows.indexOf(event.target);
        const moves = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: rows.length - 1 };
        if (rows.length) rows[(moves[key] + rows.length) % rows.length].focus();
      } else if (key.length === 1 && key !== " ") {
        const choices = inMenu ? active.rows : entries.map(entry => entry.button);
        const i = choices.indexOf(event.target);
        for (let n = 1; n <= choices.length; n++) {
          const choice = choices[(i + n) % choices.length];
          if (choice.textContent.toLowerCase().startsWith(key.toLowerCase())) {
            choice.focus();
            break;
          }
        }
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }, { signal });
    host.replaceChildren(root);
    return {
      get value() { return active?.id; },
      open(id) { return show(menus.get(id)); },
      close() { close(); },
      focus() { if (active) close(); else current?.button.focus(); },
      destroy() {
        close(false);
        events.abort();
        menus.clear();
        current = undefined;
        root.remove();
      },
    };
  };
})();
