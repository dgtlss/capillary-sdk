(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryTooltip = function CapillaryTooltip(host, options) {
    const { label, text, delay = 350, side = "top" } = options;
    const events = new AbortController();
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal });
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "cui-button cui-tooltip";
    trigger.textContent = label;
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "?";
    trigger.append(icon);
    const panel = document.createElement("div");
    panel.id = "cui-tooltip-" + ++sequence;
    panel.className = "cui-tooltip-panel";
    panel.setAttribute("role", "tooltip");
    panel.setAttribute("popover", "manual");
    panel.hidden = true;
    trigger.setAttribute("aria-describedby", panel.id);
    panel.textContent = text;
    let timer, hovering = false;
    host.replaceChildren(trigger, panel);

    let listeners;
    function position() {
      const rect = trigger.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      if (!trigger.getClientRects().length || rect.bottom < 0 || rect.top > clientHeight ||
          rect.left > clientWidth || rect.right < 0) return close();
      const above = rect.top - 14, below = clientHeight - rect.bottom - 14;
      const height = panel.scrollHeight + 2;
      const top = side === "top" ? above >= height || above >= below : below < height && above > below;
      panel.style.maxHeight = Math.max(0, top ? above : below) + "px";
      const x = rect.left + (rect.width - panel.offsetWidth) / 2;
      panel.style.left = Math.max(8, Math.min(x, clientWidth - panel.offsetWidth - 8)) + "px";
      panel.style.top = (top ? rect.top - panel.offsetHeight - 6 : rect.bottom + 6) + "px";
    }
    const observer = new ResizeObserver(() => { if (!panel.hidden) position(); });
    // A scroller may clip the trigger even while its bounds are inside the window.
    const visibility = new IntersectionObserver(entries => {
      if (!entries.at(-1).isIntersecting) close();
    });
    function close() {
      clearTimeout(timer);
      document.removeEventListener("keydown", escape, true);
      if (panel.hidden) return;
      listeners.abort();
      observer.disconnect();
      visibility.disconnect();
      panel.hidePopover?.();
      panel.hidden = true;
    }
    function open() {
      clearTimeout(timer);
      if (events.signal.aborted || !panel.hidden || !panel.isConnected) return;
      panel.hidden = false;
      panel.showPopover?.();
      listeners = new AbortController();
      const capture = { capture: true, signal: listeners.signal };
      function outside(event) {
        const path = event.composedPath();
        if (!path.includes(panel) && !path.includes(trigger)) close();
      }
      document.addEventListener("pointerdown", outside, capture);
      document.addEventListener("focusin", outside, capture);
      document.addEventListener("scroll", event => {
        if (!panel.contains(event.target)) position();
      }, capture);
      window.addEventListener("resize", position, capture);
      window.addEventListener("blur", () => close(), { signal: listeners.signal });
      visibility.observe(trigger);
      observer.observe(trigger);
      observer.observe(panel);
      position();
      if (!panel.hidden) document.addEventListener("keydown", escape, true);
    }

    function escape(event) {
      if (event.key !== "Escape" || event.isComposing) return;
      if (!panel.hidden) {
        event.preventDefault();
        event.stopPropagation();
      }
      close();
    }
    function leave() {
      hovering = false;
      clearTimeout(timer);
      // Allow the pointer to cross the gap between trigger and tooltip.
      if (panel.hidden) close();
      else if (document.activeElement !== trigger) timer = setTimeout(close, 160);
    }
    listen(trigger, "pointerenter", event => {
      if (event.pointerType === "touch") return;
      hovering = true;
      clearTimeout(timer);
      if (panel.hidden) {
        document.addEventListener("keydown", escape, true);
        timer = setTimeout(open, delay);
      }
    });
    listen(panel, "pointerenter", () => {
      hovering = true;
      clearTimeout(timer);
    });
    listen(trigger, "pointerleave", leave);
    listen(panel, "pointerleave", leave);
    listen(trigger, "focus", open);
    listen(trigger, "click", open);
    listen(trigger, "blur", () => { if (!hovering) close(); });

    return {
      trigger, open, close,
      get isOpen() { return !panel.hidden; },
      setText(value) {
        panel.textContent = value;
        if (!panel.hidden) position();
      },
      destroy() {
        events.abort();
        close();
        panel.remove();
        trigger.remove();
      },
    };
  };
})();
