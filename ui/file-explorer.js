// Nodes are supplied by the app. The explorer never grants or assumes file access.
globalThis.CapillaryFileExplorer = function CapillaryFileExplorer(host, options) {
  "use strict";
  function render(node) {
    const item = document.createElement("span");
    item.className = node.children ? "cui-file cui-folder" : "cui-file";
    item.title = item.textContent = node.label;
    return item;
  }
  const tree = CapillaryUI.tree(host, { label: "Files", empty: "No files", rowHeight: 28, render, ...options });
  host.classList.add("cui-explorer");
  return {
    select: tree.select,
    set(nodes, selectedId = tree.selected?.id) { tree.set(nodes, selectedId); },
    get selected() { return tree.selected; },
    destroy() { tree.destroy(); host.classList.remove("cui-explorer"); },
  };
};
