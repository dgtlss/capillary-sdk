globalThis.CapillarySeparator = function CapillarySeparator(host, options) {
  "use strict";
  const { orientation = "horizontal", label, decorative = false } = options || {};
  const root = host.ownerDocument.createElement("div");
  root.className = "cui-separator";
  root.setAttribute("role", "separator");
  if (decorative) root.setAttribute("aria-hidden", "true");
  if (label) {
    root.textContent = label;
    root.setAttribute("aria-label", label);
  }
  function setOrientation(next) {
    if (next !== "horizontal" && next !== "vertical") throw new RangeError("Invalid separator orientation.");
    root.setAttribute("aria-orientation", next);
  }
  setOrientation(orientation);
  host.replaceChildren(root);
  return {
    element: root,
    get orientation() { return root.getAttribute("aria-orientation"); },
    setOrientation,
    destroy() { root.remove(); },
  };
};
