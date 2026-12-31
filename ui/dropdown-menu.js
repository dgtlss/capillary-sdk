(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryDropdownMenu = function CapillaryDropdownMenu(host, options) {
    const { label, items, side = "bottom", align = "start" } = options;
    const events = new AbortController();
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal });
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "cui-button cui-dropdown-menu";
    trigger.textContent = label;
    const panel = document.createElement("div");
    panel.id = "cui-dropdown-menu-" + ++sequence;
    panel.className = "cui-dropdown-menu-panel";
    panel.setAttribute("role", "menu");
    panel.setAttribute("popover", "manual");
    panel.hidden = true;
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-controls", panel.id);
    trigger.setAttribute("aria-expanded", "false");
    panel.setAttribute("aria-label", label);
    panel.tabIndex = -1;
    const enabled = [];
    for (const item of items) {
      const row = document.createElement("button");
      row.type = "button";
      row.tabIndex = -1;
      row.setAttribute("role", "menuitem");
      row.textContent = item.label;
      if (item.hint) {
        const hint = document.createElement("kbd");
        hint.className = "cui-hint";
        hint.textContent = item.hint;
        row.append(hint);
      }
      row.disabled = Boolean(item.disabled);
      if (!row.disabled) {
        enabled.push(row);
        listen(row, "click", () => {
          if (panel.hidden) return;
          close();
          item.run(trigger);
        });
      }
      panel.append(row);
    }
    host.replaceChildren(trigger, panel);

    let listeners;
    function position() {
      const rect = trigger.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      if (!trigger.getClientRects().length || rect.bottom < 0 || rect.top > clientHeight ||
          rect.left > clientWidth || rect.right < 0) return close(false);
      const above = rect.top - 14, below = clientHeight - rect.bottom - 14;
      const height = panel.scrollHeight + 2;
      const top = side === "top" ? above >= height || above >= below : below < height && above > below;
      panel.style.maxHeight = Math.max(0, top ? above : below) + "px";
      const end = align === "end";
      const x = end !== (getComputedStyle(trigger).direction === "rtl") ? rect.right - panel.offsetWidth : rect.left;
      panel.style.left = Math.max(8, Math.min(x, clientWidth - panel.offsetWidth - 8)) + "px";
      panel.style.top = (top ? rect.top - panel.offsetHeight - 6 : rect.bottom + 6) + "px";
    }
    const observer = new ResizeObserver(() => { if (!panel.hidden) position(); });
    // A scroller may clip the trigger even while its bounds are inside the window.
    const visibility = new IntersectionObserver(entries => {
      if (!entries.at(-1).isIntersecting) close(false);
    });
    function close(restore = true) {
      if (panel.hidden) return;
      listeners.abort();
      observer.disconnect();
      visibility.disconnect();
      panel.hidePopover?.();
      panel.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
    }
    function open(last = false) {
      if (events.signal.aborted || !panel.hidden || !panel.isConnected) return;
      panel.hidden = false;
      panel.showPopover?.();
      trigger.setAttribute("aria-expanded", "true");
      listeners = new AbortController();
      const capture = { capture: true, signal: listeners.signal };
      function outside(event) {
        const path = event.composedPath();
        if (!path.includes(panel) && !path.includes(trigger)) close(false);
      }
      document.addEventListener("pointerdown", outside, capture);
      document.addEventListener("focusin", outside, capture);
      document.addEventListener("scroll", event => {
        if (!panel.contains(event.target)) position();
      }, capture);
      window.addEventListener("resize", position, capture);
      window.addEventListener("blur", () => close(false), { signal: listeners.signal });
      visibility.observe(trigger);
      observer.observe(trigger);
      observer.observe(panel);
      position();
      if (!panel.hidden) (enabled.at(last ? -1 : 0) || panel).focus();
    }

    listen(trigger, "click", () => panel.hidden ? open() : close());
    listen(trigger, "keydown", event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      open(event.key === "ArrowUp");
    });
    listen(panel, "keydown", event => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      const { key } = event;
      if (key === "Tab") return close();
      const index = enabled.indexOf(event.target);
      const count = enabled.length;
      if (key === "Escape") close();
      else if (key === "Home") enabled[0]?.focus();
      else if (key === "End") enabled.at(-1)?.focus();
      else if (key === "ArrowDown" || key === "ArrowUp") {
        if (count) enabled[(index + (key === "ArrowDown" ? 1 : -1) + count) % count].focus();
      } else if (key.length === 1 && key !== " ") {
        for (let i = 1; i <= count; i++) {
          const row = enabled[(index + i) % count];
          if (row.textContent.toLowerCase().startsWith(key.toLowerCase())) {
            row.focus();
            break;
          }
        }
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });

    return {
      trigger, open: () => open(), close: () => close(),
      get isOpen() { return !panel.hidden; },
      destroy() {
        events.abort();
        close(false);
        panel.remove();
        trigger.remove();
      },
    };
  };
})();
