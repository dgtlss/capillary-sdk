(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryNavigationMenu = function CapillaryNavigationMenu(host, options) {
    const { label, items, value, onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("nav");
    root.className = "cui-navigation-menu";
    root.setAttribute("aria-label", label);
    const events = new AbortController();
    const { signal } = events;
    const destinations = new Map();
    const top = [];
    let current, expanded, outside;

    function close(restore = true) {
      if (!expanded) return;
      const { button, panel } = expanded;
      outside.abort();
      expanded = undefined;
      button.setAttribute("aria-expanded", "false");
      panel.hidden = true;
      if (restore) button.focus();
    }
    function open(group) {
      if (expanded === group) return;
      close(false);
      expanded = group;
      group.button.setAttribute("aria-expanded", "true");
      group.panel.hidden = false;
      outside = new AbortController();
      const dismiss = event => {
        if (!event.composedPath().includes(root)) close(false);
      };
      const capture = { capture: true, signal: outside.signal };
      doc.addEventListener("pointerdown", dismiss, capture);
      doc.addEventListener("focusin", dismiss, capture);
    }
    function select(id, notify = true) {
      const entry = destinations.get(id);
      if (!entry) return false;
      if (expanded) close(expanded.panel.contains(doc.activeElement));
      if (current === id) return true;
      const previous = destinations.get(current);
      previous?.element.removeAttribute("aria-current");
      previous?.group?.button.classList.remove("cui-nav-active");
      current = id;
      entry.element.setAttribute("aria-current", "page");
      entry.group?.button.classList.add("cui-nav-active");
      if (notify) onChange?.(id);
      return true;
    }
    function destination({ id, label, href }, group) {
      if (!id || destinations.has(id)) throw new Error("Each destination needs a unique ID.");
      const element = doc.createElement(href === undefined ? "button" : "a");
      element.textContent = label;
      if (href === undefined) element.type = "button";
      else {
        const url = new URL(href, "https://localhost/");
        if (!["http:", "https:"].includes(url.protocol)) throw new TypeError("Unsafe navigation URL.");
        element.setAttribute("href", href);
      }
      element.addEventListener("click", event => {
        if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) select(id);
      }, { signal });
      destinations.set(id, { element, group });
      return element;
    }

    for (const item of items) {
      if (!item.children) {
        const element = destination(item);
        root.append(element);
        top.push(element);
        continue;
      }
      if (!item.children.length) throw new Error("Each navigation section needs a destination.");
      const button = doc.createElement("button");
      button.type = "button";
      button.textContent = item.label;
      button.setAttribute("aria-expanded", "false");
      const panel = doc.createElement("div");
      panel.hidden = true;
      panel.id = "cui-nav-section-" + ++sequence;
      panel.setAttribute("role", "group");
      panel.setAttribute("aria-label", item.label);
      button.setAttribute("aria-controls", panel.id);
      const group = { button, panel };
      for (const child of item.children) panel.append(destination(child, group));
      button.addEventListener("click", () => {
        if (expanded === group) close();
        else {
          button.focus();
          open(group);
        }
      }, { signal });
      button.addEventListener("keydown", event => {
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        open(group);
        (event.key === "ArrowDown" ? panel.firstElementChild : panel.lastElementChild).focus();
      }, { signal });
      top.push(button);
      root.append(button, panel);
    }
    root.addEventListener("focusin", event => {
      if (expanded && event.target !== expanded.button && !expanded.panel.contains(event.target)) close(false);
    }, { signal });
    root.addEventListener("keydown", event => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
      if (event.key === "Escape" && expanded) {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      const row = expanded?.panel.contains(event.target) ? [...expanded.panel.children] : top;
      const i = row.indexOf(event.target);
      const step = getComputedStyle(root).direction === "rtl" ? -1 : 1;
      const moves = { ArrowLeft: i - step, ArrowRight: i + step, Home: 0, End: row.length - 1 };
      if (row !== top) {
        moves.ArrowDown = i + 1;
        moves.ArrowUp = i - 1;
      }
      if (i < 0 || !Object.hasOwn(moves, event.key)) return;
      event.preventDefault();
      row[(moves[event.key] + row.length) % row.length].focus();
    }, { signal });
    select(value, false);
    host.replaceChildren(root);
    return {
      get value() { return current; },
      select(id) { return select(id); },
      close() { close(); },
      destroy() {
        close(false);
        events.abort();
        destinations.clear();
        root.remove();
      },
    };
  };
})();
