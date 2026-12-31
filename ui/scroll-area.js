globalThis.CapillaryScrollArea = function CapillaryScrollArea(host, options) {
  "use strict";
  const { label, content, height = 180, onScroll } = options;
  if (!Number.isFinite(height) || height <= 0) throw new RangeError("Expected a positive scroll area height.");
  const root = host.ownerDocument.createElement("div");
  root.className = "cui-scroll-area";
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", label);
  root.tabIndex = 0;
  root.style.height = height + "px";
  if (content != null) root.append(content);
  host.replaceChildren(root);

  const position = () => ({ top: root.scrollTop, left: root.scrollLeft });
  if (onScroll) root.onscroll = () => onScroll(position());
  return {
    element: root,
    get position() { return position(); },
    scrollTo(next) { root.scrollTo(next); },
    setContent(next) { root.replaceChildren(next); },
    focus() { root.focus(); },
    destroy() { root.onscroll = null; root.remove(); },
  };
};
