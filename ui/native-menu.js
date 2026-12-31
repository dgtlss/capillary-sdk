// Experimental renderer companion. Blood owns menu registration and forwards IDs via ui.emit.
(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryNativeMenu = function CapillaryNativeMenu(host, options) {
    const { label = "Menu", items = [], event, subscribe, onAction } = options ?? {};
    const root = document.createElement("div");
    root.className = "cui-native-menu";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "cui-button";
    trigger.textContent = label;
    const menu = document.createElement("div");
    menu.id = "cui-native-menu-" + ++sequence;
    menu.hidden = true;
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", label);
    trigger.setAttribute("aria-controls", menu.id);
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    status.textContent = items.length ? "No command selected" : "No commands";
    root.append(trigger, status, menu);
    const commands = new Map();
    const events = new AbortController();
    const { signal } = events;
    let outside, lastId;
    for (const { id, label, disabled } of items) {
      if (!id || typeof id !== "string" || commands.has(id)) throw new TypeError("Expected a unique menu ID.");
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.setAttribute("role", "menuitem");
      button.setAttribute("aria-disabled", String(Boolean(disabled)));
      button.textContent = label;
      button.addEventListener("click", () => {
        if (menu.hidden || disabled) return;
        close();
        select(id);
      }, { signal });
      menu.append(button);
      commands.set(id, button);
    }
    trigger.disabled = !commands.size;

    function select(id) {
      const command = commands.get(id);
      if (signal.aborted || !command || command.getAttribute("aria-disabled") === "true") return;
      lastId = id;
      status.textContent = "Selected " + command.textContent;
      onAction?.(id);
    }
    function close(restore = true) {
      if (menu.hidden) return;
      outside.abort();
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (restore) trigger.focus();
    }
    function open(last = false) {
      if (signal.aborted || !menu.hidden || trigger.disabled) return;
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      outside = new AbortController();
      function dismiss(event) {
        if (!root.contains(event.target)) close(false);
      }
      // Collapsing on pointerdown would move controls below the menu before their click.
      document.addEventListener("click", dismiss, { capture: true, signal: outside.signal });
      window.addEventListener("blur", () => close(false), { signal: outside.signal });
      (last ? menu.lastElementChild : menu.firstElementChild).focus();
    }
    trigger.addEventListener("click", () => menu.hidden ? open() : close(), { signal });
    trigger.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      open(event.key === "ArrowUp");
    }, { signal });
    menu.addEventListener("keydown", event => {
      const row = event.target;
      if (event.key === "Tab") return close();
      if (event.key === "Escape") close();
      else if (event.key === "ArrowDown") (row.nextElementSibling || menu.firstElementChild).focus();
      else if (event.key === "ArrowUp") (row.previousElementSibling || menu.lastElementChild).focus();
      else if (event.key === "Home") menu.firstElementChild.focus();
      else if (event.key === "End") menu.lastElementChild.focus();
      else if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
        let match = row;
        for (let i = 0; i < commands.size; ++i) {
          match = match.nextElementSibling || menu.firstElementChild;
          if (match.textContent.toLowerCase().startsWith(event.key.toLowerCase())) {
            match.focus();
            break;
          }
        }
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }, { signal });
    const stop = subscribe ? subscribe(select) : event ? globalThis.capillary?.on?.(event, select) : undefined;
    host.replaceChildren(root);
    return {
      open() { open(); }, close() { close(); },
      get expanded() { return !menu.hidden; },
      get lastId() { return lastId; },
      destroy() {
        if (signal.aborted) return;
        events.abort();
        close(false);
        root.remove();
        stop?.();
      },
    };
  };
})();
