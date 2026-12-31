globalThis.CapillaryBreadcrumb = function CapillaryBreadcrumb(host, options) {
  "use strict";
  const { label = "Breadcrumb", onSelect } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement("nav");
  root.className = "cui-breadcrumb";
  root.setAttribute("aria-label", label);
  const trail = doc.createElement("ol");
  trail.setAttribute("role", "list");
  root.append(trail);
  let items = [], destroyed = false;

  function set(next) {
    if (destroyed) return;
    const fragment = doc.createDocumentFragment();
    next.forEach(({ label, href }, index) => {
      const li = doc.createElement("li");
      const current = index === next.length - 1;
      const tag = current ? "span" : href !== undefined ? "a" : onSelect ? "button" : "span";
      const item = doc.createElement(tag);
      item.textContent = label;
      if (current) {
        item.setAttribute("aria-current", "page");
        item.tabIndex = -1;
      }
      if (tag === "button") item.type = "button";
      if (tag === "a") {
        const url = new URL(href, "https://localhost/");
        if (!["http:", "https:"].includes(url.protocol)) throw new TypeError("Unsafe breadcrumb URL.");
        item.setAttribute("href", href);
      }
      li.append(item);
      fragment.append(li);
    });
    const focused = trail.contains(doc.activeElement);
    items = [...next];
    trail.replaceChildren(fragment);
    root.hidden = !items.length;
    if (focused) trail.querySelector("[aria-current]")?.focus();
  }
  trail.onclick = event => {
    const item = event.target.closest("a,button");
    if (!item || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const index = [...trail.children].indexOf(item.parentElement);
    if (index >= 0) onSelect?.(items[index], index, event);
  };
  set(options.items);
  host.replaceChildren(root);
  return {
    get current() { return items.at(-1); },
    set,
    destroy() {
      destroyed = true;
      trail.onclick = null;
      root.remove();
    },
  };
};
