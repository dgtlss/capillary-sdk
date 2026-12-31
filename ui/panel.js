(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryPanel = function CapillaryPanel(host, options) {
    const { title, actions, content, height } = options;
    if (height !== undefined && (!Number.isFinite(height) || height <= 0)) {
      throw new RangeError("Expected a positive panel height.");
    }
    const doc = host.ownerDocument;
    const root = doc.createElement("section");
    root.className = "cui-panel";
    const header = doc.createElement("div");
    header.className = "cui-panel-header";
    const heading = doc.createElement("h2");
    heading.id = "cui-panel-" + ++sequence;
    heading.textContent = title;
    root.setAttribute("aria-labelledby", heading.id);
    header.append(heading);
    if (actions != null) header.append(actions);
    const body = doc.createElement("div");
    body.className = "cui-panel-body";
    if (height !== undefined) {
      body.style.height = height + "px";
      body.tabIndex = 0;
      body.setAttribute("role", "group");
      body.setAttribute("aria-labelledby", heading.id);
    }
    if (content != null) body.append(content);
    root.append(header, body);
    host.replaceChildren(root);
    return {
      element: root, body,
      setTitle(next) { heading.textContent = next; },
      setContent(next) { body.replaceChildren(next); },
      destroy() { root.remove(); },
    };
  };
})();
