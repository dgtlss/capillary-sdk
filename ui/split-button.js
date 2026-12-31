(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillarySplitButton = function CapillarySplitButton(host, options) {
    const { label, menuLabel = "More actions", items, onClick } = options;
    const doc = host.ownerDocument;
    const view = doc.defaultView;
    const root = doc.createElement("div");
    root.className = "cui-split-button";
    root.setAttribute("role", "group");
    const primary = doc.createElement("button");
    primary.id = "cui-split-action-" + ++sequence;
    root.setAttribute("aria-labelledby", primary.id);
    primary.type = "button";
    primary.className = "cui-button cui-primary";
    primary.textContent = label;
    const trigger = doc.createElement("button");
    trigger.type = "button";
    trigger.className = "cui-button cui-primary";
    trigger.setAttribute("aria-label", menuLabel);
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    const menu = doc.createElement("div");
    menu.id = primary.id + "-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", menuLabel);
    menu.setAttribute("popover", "manual");
    menu.tabIndex = -1;
    menu.hidden = true;
    trigger.setAttribute("aria-controls", menu.id);
    root.append(primary, trigger, menu);
    const events = new AbortController();
    const { signal } = events;
    let listeners;
    const enabled = [];

    function close(restore = true) {
      if (menu.hidden) return;
      listeners.abort();
      menu.hidePopover?.();
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (restore) trigger.focus({ preventScroll: true });
    }
    function show(last = false) {
      if (trigger.disabled || signal.aborted || !root.isConnected || !menu.hidden) return;
      menu.hidden = false;
      menu.showPopover?.();
      trigger.setAttribute("aria-expanded", "true");
      const rect = root.getBoundingClientRect();
      const x = view.getComputedStyle(root).direction === "rtl" ? rect.left : rect.right - menu.offsetWidth;
      const right = doc.documentElement.clientWidth - menu.offsetWidth - 6;
      const bottom = doc.documentElement.clientHeight - menu.offsetHeight - 6;
      const above = rect.top - menu.offsetHeight - 4;
      menu.style.left = Math.max(6, Math.min(x, right)) + "px";
      menu.style.top = Math.max(6, rect.bottom + 4 <= bottom ? rect.bottom + 4 : above >= 6 ? above : bottom) + "px";
      (enabled.at(last ? -1 : 0) || menu).focus();

      listeners = new AbortController();
      const capture = { capture: true, signal: listeners.signal };
      function outside(event) {
        const path = event.composedPath();
        if (!path.includes(trigger) && !path.includes(menu)) close(false);
      }
      doc.addEventListener("pointerdown", outside, capture);
      doc.addEventListener("focusin", outside, capture);
      doc.addEventListener("scroll", event => {
        if (!event.composedPath().includes(menu)) close();
      }, capture);
      view.addEventListener("resize", () => close(), capture);
      view.addEventListener("blur", () => close(), { signal: listeners.signal });
    }
    function setDisabled(disabled) {
      if (disabled) close(false);
      primary.disabled = disabled;
      trigger.disabled = disabled || !items.length;
    }
    for (const item of items) {
      const row = doc.createElement("button");
      row.type = "button";
      row.tabIndex = -1;
      row.setAttribute("role", "menuitem");
      row.textContent = item.label;
      row.disabled = !!item.disabled;
      if (!row.disabled) {
        enabled.push(row);
        row.addEventListener("click", () => {
          if (menu.hidden) return;
          close();
          item.run(primary);
        }, { signal });
      }
      menu.append(row);
    }
    primary.addEventListener("click", () => {
      close(false);
      onClick(primary);
    }, { signal });
    trigger.addEventListener("click", () => menu.hidden ? show() : close(), { signal });
    root.addEventListener("keydown", event => {
      const { key } = event;
      if (key === "Tab") return close();
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (menu.hidden) {
        if (key !== "ArrowDown" && key !== "ArrowUp") return;
        show(key === "ArrowUp");
      } else if (key === "Escape") close();
      else {
        const i = enabled.indexOf(event.target);
        const moves = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: enabled.length - 1 };
        if (Object.hasOwn(moves, key)) {
          if (enabled.length) enabled[(moves[key] + enabled.length) % enabled.length].focus();
        } else if (key.length === 1 && key !== " ") {
          for (let n = 1; n <= enabled.length; n++) {
            const row = enabled[(i + n) % enabled.length];
            if (row.textContent.toLowerCase().startsWith(key.toLowerCase())) {
              row.focus();
              break;
            }
          }
        } else return;
      }
      event.preventDefault();
      event.stopPropagation();
    }, { signal });
    setDisabled(!!options.disabled);
    host.replaceChildren(root);
    return {
      get expanded() { return !menu.hidden; },
      open() { show(); },
      close() { close(); },
      focus() { primary.focus(); },
      setDisabled,
      setLabel(label) {
        primary.textContent = label;
      },
      destroy() {
        close(false);
        events.abort();
        root.remove();
      },
    };
  };
})();
