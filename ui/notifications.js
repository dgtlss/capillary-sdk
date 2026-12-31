globalThis.CapillaryNotifications = function CapillaryNotifications(host, options) {
  "use strict";
  const { label, limit } = options;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw new RangeError("Expected a positive notification limit.");
  }
  const stack = document.createElement("section");
  stack.className = "cui-notifications";
  stack.setAttribute("aria-label", label);
  stack.tabIndex = -1;
  host.replaceChildren(stack);
  const entries = new Map();
  let sequence = 0, destroyed = false;

  function dismiss(id) {
    const entry = entries.get(id);
    if (!entry) return;
    const { row, controller } = entry;
    const focused = row.contains(document.activeElement);
    const neighbor = row.nextElementSibling ?? row.previousElementSibling;
    entries.delete(id);
    controller.abort();
    row.remove();
    if (focused) (neighbor?.lastElementChild ?? stack).focus();
  }

  function clear() {
    const focused = stack.contains(document.activeElement);
    for (const { controller } of entries.values()) controller.abort();
    entries.clear();
    stack.replaceChildren();
    if (focused && !destroyed) stack.focus();
  }

  // Track hover and focus independently and only count time outside both.
  function expire(row, id, remaining, signal) {
    let timer, started, hovered = false, focused = false;
    function update() {
      if (hovered || focused) {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
          remaining -= performance.now() - started;
        }
      } else if (timer === undefined) {
        started = performance.now();
        timer = setTimeout(() => dismiss(id), remaining);
      }
    }
    row.addEventListener("mouseenter", () => { hovered = true; update(); }, { signal });
    row.addEventListener("mouseleave", () => { hovered = false; update(); }, { signal });
    row.addEventListener("focusin", () => { focused = true; update(); }, { signal });
    row.addEventListener("focusout", event => { focused = row.contains(event.relatedTarget); update(); }, { signal });
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    update();
  }

  function show({ message, kind = "info", duration = 0, action }) {
    const id = ++sequence;
    if (destroyed) return id;
    if (!["info", "success", "error"].includes(kind)) throw new RangeError("Unknown notification kind.");
    if (!Number.isFinite(duration) || duration < 0 || duration > 2147483647) {
      throw new RangeError("Expected a valid notification duration in milliseconds.");
    }
    const controller = new AbortController();
    const { signal } = controller;
    const row = document.createElement("div");
    row.className = "cui-notification";
    row.dataset.kind = kind;
    const body = document.createElement("div");
    const text = document.createElement("div");
    text.setAttribute("role", kind === "error" ? "alert" : "status");
    const title = document.createElement("strong");
    title.textContent = kind[0].toUpperCase() + kind.slice(1);
    body.append(text);
    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cui-button";
      button.textContent = action.label;
      button.addEventListener("click", () => action.run(), { signal });
      body.append(button);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "cui-notification-close";
    close.title = "Dismiss";
    close.setAttribute("aria-label", "Dismiss " + message);
    close.addEventListener("click", () => dismiss(id), { signal });
    row.append(body, close);
    stack.append(row);
    entries.set(id, { row, controller });
    text.append(title, " ", String(message));
    if (duration) expire(row, id, duration, signal);
    if (limit !== undefined && entries.size > limit) dismiss(entries.keys().next().value);
    return id;
  }

  return {
    show, dismiss, clear,
    destroy() {
      destroyed = true;
      clear();
      stack.remove();
    },
  };
};
