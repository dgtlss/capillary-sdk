(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryPopover = function CapillaryPopover(host, options) {
    const { label, title = label, content, dismiss = "Close", side = "bottom", align = "start" } = options;
    const events = new AbortController();
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal });
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "cui-button cui-popover";
    trigger.textContent = label;
    const panel = document.createElement("div");
    panel.id = "cui-popover-" + ++sequence;
    panel.className = "cui-popover-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("popover", "manual");
    panel.hidden = true;
    panel.tabIndex = -1;
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", panel.id);
    trigger.setAttribute("aria-expanded", "false");
    const heading = document.createElement("h2");
    heading.id = panel.id + "-title";
    heading.textContent = title;
    panel.setAttribute("aria-labelledby", heading.id);
    const body = document.createElement("div");
    body.className = "cui-popover-content";
    body.append(content);
    if (typeof content === "string") {
      body.id = panel.id + "-description";
      panel.setAttribute("aria-describedby", body.id);
    }
    const done = document.createElement("button");
    done.type = "button";
    done.className = "cui-button";
    done.textContent = dismiss;
    panel.append(heading, body, done);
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
    function open() {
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
      if (!panel.hidden && !panel.contains(document.activeElement)) {
        const first = body.querySelector("button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, [tabindex='0']");
        first?.focus({ preventScroll: true });
        if (!panel.contains(document.activeElement)) {
          const target = panel.scrollHeight > panel.clientHeight ? panel : done;
          target.focus({ preventScroll: true });
        }
      }
    }

    listen(trigger, "click", () => panel.hidden ? open() : close());
    listen(done, "click", () => close());
    function keydown(event) {
      if (event.defaultPrevented || panel.hidden || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Tab" && event.shiftKey && event.target === trigger) close(false);
    }
    listen(trigger, "keydown", keydown);
    listen(panel, "keydown", keydown);

    return {
      trigger, open, close: () => close(),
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
