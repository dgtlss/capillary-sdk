(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryContextMenu = function CapillaryContextMenu(host, options) {
    const { label, trigger = label, target = host, items } = options;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cui-button cui-context-trigger";
    button.textContent = trigger;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");

    const menu = document.createElement("div");
    menu.id = "cui-menu-" + ++sequence;
    menu.className = "cui-context-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", label);
    menu.setAttribute("popover", "manual");
    menu.hidden = true;
    menu.tabIndex = -1;
    button.setAttribute("aria-controls", menu.id);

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
      if (item.disabled) {
        row.disabled = true;
        row.setAttribute("aria-disabled", "true");
      } else {
        enabled.push(row);
        row.onclick = () => {
          if (menu.hidden) return;
          close();
          item.run();
        };
      }
      menu.append(row);
    }
    host.replaceChildren(button, menu);
    const addTabStop = target !== host && target.tabIndex < 0 && !target.hasAttribute("tabindex");
    if (addTabStop) target.tabIndex = 0;

    let previous, listeners, destroyed = false;
    function close(restore = true) {
      if (menu.hidden) return;
      listeners.abort();
      menu.hidePopover?.();
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      if (restore) (previous?.isConnected ? previous : button).focus({ preventScroll: true });
      previous = null;
    }
    function show(anchor, point, last = false) {
      if (destroyed || !host.isConnected) return;
      if (!menu.hidden) close(false);
      previous = document.activeElement;
      if (previous === document.body || menu.contains(previous)) previous = anchor.tabIndex >= 0 ? anchor : button;
      menu.hidden = false;
      menu.showPopover?.();
      button.setAttribute("aria-expanded", "true");

      const rect = anchor.getBoundingClientRect();
      const x = point?.clientX ?? rect.left;
      const y = point?.clientY ?? rect.bottom + 4;
      const above = (point?.clientY ?? rect.top - 4) - menu.offsetHeight;
      const right = document.documentElement.clientWidth - menu.offsetWidth - 6;
      const bottom = document.documentElement.clientHeight - menu.offsetHeight - 6;
      menu.style.left = Math.max(6, Math.min(x, right)) + "px";
      menu.style.top = Math.max(6, y <= bottom ? y : above >= 6 ? above : bottom) + "px";
      (enabled.at(last ? -1 : 0) || menu).focus();

      listeners = new AbortController();
      const capture = { capture: true, signal: listeners.signal };
      function outside(event) {
        if (!menu.contains(event.target) && !button.contains(event.target)) close(false);
      }
      document.addEventListener("pointerdown", outside, capture);
      document.addEventListener("focusin", outside, capture);
      document.addEventListener("scroll", event => {
        if (!menu.contains(event.target)) close();
      }, capture);
      window.addEventListener("resize", () => close(), capture);
      window.addEventListener("blur", () => close(), { signal: listeners.signal });
    }

    menu.onkeydown = event => {
      const { key } = event;
      const index = enabled.indexOf(document.activeElement);
      const count = enabled.length;
      if (key === "Tab") return close();
      if (key === "Escape") close();
      else if (key === "Home") enabled[0]?.focus();
      else if (key === "End") enabled.at(-1)?.focus();
      else if (key === "ArrowDown" || key === "ArrowUp") {
        if (count) enabled[(index + (key === "ArrowDown" ? 1 : -1) + count) % count].focus();
      } else if (key.length === 1 && key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
        for (let step = 1; step <= count; step++) {
          const row = enabled[(index + step) % count];
          if (row.textContent.toLowerCase().startsWith(key.toLowerCase())) {
            row.focus();
            break;
          }
        }
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    button.onclick = () => menu.hidden ? show(button) : close();
    button.onkeydown = event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      show(button, null, event.key === "ArrowUp");
    };
    function context(event) {
      if (event.defaultPrevented || menu.contains(event.target)) return;
      event.preventDefault();
      show(event.target, event.type === "contextmenu" ? event : null);
    }
    function shortcut(event) {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) context(event);
    }
    target.addEventListener("contextmenu", context);
    target.addEventListener("keydown", shortcut);
    return {
      open() { if (menu.hidden) show(button); },
      close() { close(); },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        close();
        target.removeEventListener("contextmenu", context);
        target.removeEventListener("keydown", shortcut);
        if (addTabStop && target.tabIndex === 0) target.removeAttribute("tabindex");
        menu.remove();
        button.remove();
      },
    };
  };
})();
