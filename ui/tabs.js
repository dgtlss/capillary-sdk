(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryTabs = function CapillaryTabs(host, options) {
    const { label, items, value, onChange, onClose } = options;
    if (new Set(items.map(item => item.id)).size !== items.length || items.some(item => !item.id)) {
      throw new Error("Each tab needs a unique ID.");
    }
    const root = document.createElement("div");
    root.className = "cui-tabs";
    root.hidden = true;
    const strip = document.createElement("div");
    strip.className = "cui-tab-strip";
    const list = document.createElement("div");
    list.className = "cui-tab-list";
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", label);
    strip.append(list);
    root.append(strip);
    const tabs = new Map();
    let active, destroyed = false;

    function mount({ id, label, content, closable, dirty }) {
      const tab = document.createElement("button");
      const panel = document.createElement("div");
      tab.type = "button";
      tab.id = "cui-tab-" + ++sequence;
      tab.className = "cui-tab";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", "false");
      tab.tabIndex = -1;
      tab.title = tab.textContent = label;
      if (dirty) {
        tab.classList.add("cui-tab-dirty");
        tab.setAttribute("aria-description", "Unsaved changes");
      }
      panel.id = tab.id + "-panel";
      panel.className = "cui-tab-panel";
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
      panel.hidden = true;
      panel.append(content);
      tab.setAttribute("aria-controls", panel.id);
      list.append(tab);
      root.append(panel);

      // A separate grid row keeps close buttons outside the tablist and in their tab's column.
      const control = document.createElement(closable ? "button" : "span");
      if (closable) {
        tab.classList.add("cui-tab-closable");
        tab.setAttribute("aria-keyshortcuts", "Delete");
        control.type = "button";
        control.className = "cui-tab-close";
        control.title = "Close " + label;
        control.setAttribute("aria-label", control.title);
        control.tabIndex = -1;
        control.onclick = () => close(id);
      }
      strip.append(control);
      tab.onclick = () => activate(id, true);
      tabs.set(id, { tab, panel, control, closable });
      root.hidden = false;
    }

    function activate(id, focus, notify = true) {
      const next = tabs.get(id);
      if (!next) return false;
      const previous = tabs.get(active);
      if (previous && previous !== next) {
        previous.tab.tabIndex = -1;
        previous.tab.setAttribute("aria-selected", "false");
        previous.panel.hidden = true;
      }
      active = id;
      next.tab.tabIndex = 0;
      next.tab.setAttribute("aria-selected", "true");
      next.panel.hidden = false;
      if (focus) next.tab.focus();
      const box = next.tab.getBoundingClientRect();
      const bounds = strip.getBoundingClientRect();
      if (box.left < bounds.left) strip.scrollLeft += box.left - bounds.left;
      else if (box.right > bounds.right) strip.scrollLeft += box.right - bounds.right;
      if (notify && previous !== next) onChange?.(id);
      return true;
    }
    function select(id) {
      return activate(id, id !== active && root.contains(document.activeElement));
    }
    function close(id) {
      const entry = tabs.get(id);
      if (!entry?.closable) return false;
      const { tab, panel, control } = entry;
      const focused = tab === document.activeElement || control === document.activeElement ||
        panel.contains(document.activeElement);
      const ids = [...tabs.keys()];
      const i = ids.indexOf(id);
      tab.onclick = control.onclick = null;
      tab.remove();
      panel.remove();
      control.remove();
      tabs.delete(id);
      if (active === id) {
        active = undefined;
        if (tabs.size) activate(ids[i + 1] ?? ids[i - 1], focused);
        else root.hidden = true;
      } else if (focused) tabs.get(active).tab.focus();
      onClose?.(id);
      return true;
    }
    list.onkeydown = e => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const ids = [...tabs.keys()];
      const i = ids.findIndex(id => tabs.get(id).tab === e.target);
      if (i < 0) return;
      const step = getComputedStyle(list).direction === "rtl" ? -1 : 1;
      const moves = { ArrowLeft: i - step, ArrowRight: i + step, Home: 0, End: ids.length - 1 };
      if (e.key === "Delete") {
        if (close(ids[i])) e.preventDefault();
      } else if (Object.hasOwn(moves, e.key)) {
        e.preventDefault();
        activate(ids[(moves[e.key] + ids.length) % ids.length], true);
      }
    };

    items.forEach(mount);
    host.replaceChildren(root);
    activate(tabs.has(value) ? value : items[0]?.id, false, false);
    return {
      get value() { return active; },
      select, close,
      add(item) {
        if (destroyed) return;
        if (!item.id || tabs.has(item.id)) throw new Error("Each tab needs a unique ID.");
        mount(item);
        select(item.id);
      },
      destroy() {
        destroyed = true;
        list.onkeydown = null;
        for (const { tab, control } of tabs.values()) tab.onclick = control.onclick = null;
        tabs.clear();
        active = undefined;
        root.remove();
        root.replaceChildren();
      },
    };
  };
})();
