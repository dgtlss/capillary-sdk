globalThis.CapillaryLabel = function CapillaryLabel(host, options) {
  "use strict";
  const { text, htmlFor, required } = options;
  if (typeof htmlFor !== "string" || !htmlFor.trim()) throw new TypeError("Expected a control ID for htmlFor.");
  const element = host.ownerDocument.createElement("label");
  element.className = "cui-field-label";
  element.htmlFor = htmlFor;
  const caption = host.ownerDocument.createTextNode(text);
  element.append(caption);
  if (required) {
    const hint = host.ownerDocument.createElement("span");
    hint.className = "cui-required";
    hint.textContent = " (required)";
    element.append(hint);
  }
  host.replaceChildren(element);
  return {
    element,
    set(text) { caption.data = text; },
    destroy() { element.remove(); },
  };
};
