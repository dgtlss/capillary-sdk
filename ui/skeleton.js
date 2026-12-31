globalThis.CapillarySkeleton = function CapillarySkeleton(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("div");
  element.className = "cui-skeleton";
  const status = doc.createElement("span");
  status.className = "cui-sr-only";
  status.setAttribute("role", "status");
  const bars = doc.createElement("div");
  bars.setAttribute("aria-hidden", "true");
  element.append(status, bars);

  function set({ label = "Loading", lines = 3, avatar = false }) {
    if (!Number.isInteger(lines) || lines < 1 || lines > 100) throw new RangeError("Expected 1 to 100 skeleton lines.");
    if (status.textContent !== label) status.textContent = label;
    element.classList.toggle("cui-skeleton-avatar", avatar);
    bars.replaceChildren(...Array.from({ length: lines }, () => doc.createElement("span")));
  }
  set(options);
  host.replaceChildren(element);
  return { element, set, destroy() { element.remove(); } };
};
