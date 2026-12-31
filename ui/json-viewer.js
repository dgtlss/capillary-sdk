globalThis.CapillaryJsonViewer = function CapillaryJsonViewer(host, options) {
  "use strict";
  const doc = host.ownerDocument;
  const tree = doc.createElement("div");
  tree.className = "cui-json-viewer";
  tree.setAttribute("role", "tree");
  tree.setAttribute("aria-label", options.label);
  const branches = new WeakMap();
  let active, value, destroyed = false;

  // Only enumerate an object's own keys when it opens. Array ranges need
  // just the length. Read individual values at the final level of a range.
  function populate(group, source, keys, start, end) {
    let step = 1;
    while (end - start > step * 100) step *= 100;
    for (let i = start; i < end; i += step) {
      if (step > 1) {
        const limit = Math.min(end, i + step);
        group.append(item(i + " … " + (limit - 1), source, { keys, start: i, end: limit }));
      } else {
        const key = keys ? keys[i] : i;
        group.append(item(JSON.stringify(key), source[key]));
      }
    }
  }
  function item(name, data, range) {
    const node = doc.createElement("div"), line = doc.createElement("div");
    node.setAttribute("role", "treeitem");
    node.tabIndex = -1;
    line.className = "cui-json-line";
    const arrow = doc.createElement("span"), text = doc.createElement("span");
    arrow.className = "cui-arrow";
    arrow.setAttribute("aria-hidden", "true");
    line.append(arrow, text);
    const array = Array.isArray(data);
    const branch = data !== null && typeof data === "object";
    const literal = doc.createElement("span");
    text.append(name + (range ? "" : ": "), literal);
    literal.dataset.type = data === null ? "null" : typeof data;
    if (branch) {
      literal.textContent = range ? "" : array ? "Array(" + data.length + ")" : "{…}";
      if (!array || data.length) {
        node.setAttribute("aria-expanded", "false");
        branches.set(node, { data, range });
        arrow.classList.add("cui-branch");
      }
    } else literal.textContent = JSON.stringify(data) ?? String(data);
    node.setAttribute("aria-label", text.textContent);
    node.append(line);
    return node;
  }
  const open = node => node.getAttribute("aria-expanded") === "true";
  function toggle(node) {
    const branch = branches.get(node);
    if (!branch) return;
    if (open(node)) {
      node.lastElementChild.remove();
      node.setAttribute("aria-expanded", "false");
      return;
    }
    const { data, range } = branch;
    const keys = range ? range.keys : Array.isArray(data) ? null : Object.keys(data);
    const group = doc.createElement("div");
    group.setAttribute("role", "group");
    populate(group, data, keys, range?.start ?? 0, range?.end ?? keys?.length ?? data.length);
    if (group.childElementCount) {
      node.append(group);
      node.setAttribute("aria-expanded", "true");
    } else {
      branches.delete(node);
      node.removeAttribute("aria-expanded");
      node.querySelector(".cui-branch").classList.remove("cui-branch");
      node.querySelector("[data-type]").textContent = "{}";
      node.setAttribute("aria-label", node.textContent);
    }
  }
  function focus(node) {
    if (!node) return;
    active.tabIndex = -1;
    active = node;
    node.tabIndex = 0;
    node.focus({ preventScroll: true });
    node.firstElementChild.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function set(next, expanded = options.expanded !== false) {
    if (destroyed) return;
    const refocus = tree.contains(doc.activeElement);
    value = next;
    active = item("$", value);
    active.tabIndex = 0;
    tree.replaceChildren(active);
    if (expanded) toggle(active);
    tree.scrollTop = 0;
    if (refocus) focus(active);
  }
  const parent = node => node.parentElement === tree ? null : node.parentElement.parentElement;
  function last(node) {
    while (open(node)) node = node.lastElementChild.lastElementChild;
    return node;
  }
  tree.onclick = event => {
    const line = event.target.closest(".cui-json-line");
    if (!line) return;
    focus(line.parentElement);
    toggle(active);
  };
  tree.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let node = active;
    switch (event.key) {
      case "Home": focus(tree.firstElementChild); break;
      case "End": focus(last(tree.firstElementChild)); break;
      case "ArrowUp": focus(node.previousElementSibling ? last(node.previousElementSibling) : parent(node)); break;
      case "ArrowDown":
        if (open(node)) focus(node.lastElementChild.firstElementChild);
        else {
          while (node && !node.nextElementSibling) node = parent(node);
          focus(node?.nextElementSibling);
        }
        break;
      case "ArrowRight":
        if (open(node)) focus(node.lastElementChild.firstElementChild);
        else toggle(node);
        break;
      case "ArrowLeft":
        if (open(node)) toggle(node);
        else focus(parent(node));
        break;
      case "Enter":
      case " ": toggle(node); break;
      default: return;
    }
    event.preventDefault();
  };
  set(options.value);
  host.replaceChildren(tree);
  return {
    get value() { return value; },
    set,
    collapse() {
      if (!destroyed) set(value, false);
    },
    destroy() {
      destroyed = true;
      tree.onclick = tree.onkeydown = null;
      active = value = undefined;
      tree.replaceChildren();
      tree.remove();
    },
  };
};
