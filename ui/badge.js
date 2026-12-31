globalThis.CapillaryBadge = function CapillaryBadge(host, options) {
  "use strict";
  const element = host.ownerDocument.createElement("span");
  element.className = "cui-badge";
  function set(text, tone = element.dataset.tone) {
    if (!["neutral", "success", "warning", "danger", "info"].includes(tone)) throw new RangeError("Unknown badge tone.");
    element.dataset.tone = tone;
    element.textContent = text;
  }
  set(options.text, options.tone ?? "neutral");
  host.replaceChildren(element);
  return { element, set, destroy() { element.remove(); } };
};
