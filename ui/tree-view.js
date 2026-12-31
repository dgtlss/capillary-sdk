globalThis.CapillaryTreeView = function CapillaryTreeView(host, options) {
  "use strict";
  const view = host.ownerDocument.createElement("div");
  view.className = "cui-tree-view";
  function render(node) {
    const text = host.ownerDocument.createElement("span");
    text.title = text.textContent = node.label;
    return text;
  }
  // The core uses clientHeight to reveal the initial selection.
  host.replaceChildren(view);
  const tree = CapillaryUI.tree(view, { render, ...options });
  let destroyed = false;
  return {
    get selected() { return tree.selected; },
    select(id) { return !destroyed && tree.select(id); },
    set(nodes, selected = tree.selected?.id) {
      if (!destroyed) tree.set(nodes, selected);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      tree.set([]);
      tree.destroy();
      view.remove();
    },
  };
};
