globalThis.CapillarySpinner = function CapillarySpinner(host, options) {
  "use strict";
  options ??= {};
  const { label = "Loading", hideLabel = false, size = "medium" } = options;
  if (!["small", "medium", "large"].includes(size)) throw new RangeError("Unknown spinner size.");
  const element = host.ownerDocument.createElement("span");
  element.className = "cui-spinner";
  element.dataset.size = size;
  element.setAttribute("role", "status");
  const text = host.ownerDocument.createElement("span");
  if (hideLabel) text.className = "cui-sr-only";
  element.append(text);
  function setLabel(next) {
    if (text.textContent !== next) text.textContent = next;
  }
  setLabel(label);
  host.replaceChildren(element);
  return { element, setLabel, destroy() { element.remove(); } };
};
