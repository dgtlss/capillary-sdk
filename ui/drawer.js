(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryDrawer = function CapillaryDrawer(host, options) {
    const { title, label = title, items, side = "start", dismiss = "Close", onSelect } = options;
    if (new Set(items.map(item => item.id)).size !== items.length) {
      throw new Error("Each destination needs a unique id.");
    }
    const id = "cui-drawer-" + ++sequence;
    const events = new AbortController();
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: events.signal });
    function element(tag, className, text = "") {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      if (tag === "button") node.type = "button";
      return node;
    }

    const trigger = element("button", "cui-button cui-drawer", label);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", id);
    const panel = element("dialog", "cui-drawer-panel");
    panel.id = id;
    panel.setAttribute("aria-labelledby", id + "-title");
    const heading = element("h2", "cui-title", title);
    heading.id = id + "-title";
    panel.dataset.side = side;
    const header = element("div", "cui-drawer-header");
    const done = element("button", "cui-button", dismiss);
    listen(done, "click", close);
    header.append(heading, done);
    const nav = element("nav", "cui-drawer-nav");
    nav.setAttribute("aria-labelledby", heading.id);
    const targets = new Map();
    for (const item of items) {
      const row = element("button", "cui-drawer-item", item.label);
      if (item.hint) row.append(element("span", "cui-hint", item.hint));
      row.disabled = Boolean(item.disabled);
      if (!row.disabled) targets.set(item.id, row);
      listen(row, "click", () => {
        if (!panel.open || !select(item.id)) return;
        close();
        onSelect?.(item.id);
      });
      nav.append(row);
    }
    panel.append(header, nav);
    host.replaceChildren(trigger, panel);

    let value;
    const enabled = [...targets.values()];
    function select(next) {
      if (!targets.has(next) || events.signal.aborted) return false;
      targets.get(value)?.removeAttribute("aria-current");
      value = next;
      targets.get(next).setAttribute("aria-current", "page");
      return true;
    }
    select(options.value);
    listen(nav, "keydown", event => {
      if (event.ctrlKey || event.metaKey || event.altKey || !enabled.length) return;
      const index = enabled.indexOf(event.target);
      const moves = { Home: 0, End: enabled.length - 1, ArrowDown: index + 1, ArrowUp: index - 1 };
      if (!Object.hasOwn(moves, event.key)) return;
      event.preventDefault();
      enabled[(moves[event.key] + enabled.length) % enabled.length].focus();
    });

    function open() {
      if (events.signal.aborted || panel.open || !panel.isConnected) return;
      const initial = targets.get(value) || enabled[0] || done;
      for (const row of enabled) row.autofocus = row === initial;
      if (document.activeElement === document.body) trigger.focus({ preventScroll: true });
      panel.showModal();
    }
    function close() {
      if (!panel.open) return;
      panel.close();
    }
    listen(trigger, "click", () => {
      trigger.focus({ preventScroll: true });
      open();
    });
    listen(panel, "cancel", event => {
      event.preventDefault();
      close();
    });
    // Only dismiss when the entire gesture was on the backdrop.
    function outside(event) {
      if (event.target !== panel) return false;
      const rect = panel.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom;
    }
    let backdrop = false;
    listen(panel, "pointerdown", event => { backdrop = !event.button && outside(event); });
    listen(panel, "click", event => {
      if (backdrop && outside(event)) close();
      backdrop = false;
    });

    return {
      trigger, open, close,
      get isOpen() { return panel.open; },
      get value() { return value; },
      select,
      destroy() {
        events.abort();
        panel.close();
        panel.remove();
        trigger.remove();
      },
    };
  };
})();
