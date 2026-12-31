// Experimental in-page companion to desktop.tray. A renderer cannot install or update an OS tray icon.
globalThis.CapillarySystemTray = function CapillarySystemTray(host, options) {
  "use strict";
  const { label = "System tray", status = "No recent activity", items = [], event, subscribe, onAction } = options ?? {};
  const root = document.createElement("div");
  root.className = "cui-system-tray";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const heading = document.createElement("strong");
  heading.textContent = label;
  const message = document.createElement("span");
  message.setAttribute("role", "status");
  message.textContent = status;
  const actions = document.createElement("div");
  root.append(heading, message, actions);

  const buttons = new Map();
  const events = new AbortController();
  const { signal } = events;
  let lastId;
  function setStatus(text) {
    if (!signal.aborted) message.textContent = text;
  }
  function select(id) {
    const button = buttons.get(id);
    if (signal.aborted || !button || button.disabled) return;
    lastId = id;
    setStatus("Selected " + button.textContent);
    onAction?.(id);
  }
  for (const { id, label, disabled } of items) {
    if (!id || typeof id !== "string" || buttons.has(id)) throw new TypeError("Expected a unique tray ID.");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cui-button";
    button.textContent = label;
    button.disabled = Boolean(disabled);
    button.addEventListener("click", () => select(id), { signal });
    buttons.set(id, button);
    actions.append(button);
  }
  const stop = subscribe ? subscribe(select) : event ? globalThis.capillary?.on?.(event, select) : undefined;
  host.replaceChildren(root);
  return {
    setStatus,
    get status() { return message.textContent; },
    get lastId() { return lastId; },
    destroy() {
      if (signal.aborted) return;
      events.abort();
      root.remove();
      stop?.();
    },
  };
};
