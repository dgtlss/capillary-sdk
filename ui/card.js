(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryCard = function CapillaryCard(host, options = {}) {
    const { title, description, content, footer } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("article");
    root.className = "cui-card";
    if (title) {
      const heading = doc.createElement("h2");
      heading.className = "cui-card-title";
      heading.id = "cui-card-" + ++sequence;
      heading.textContent = title;
      root.setAttribute("aria-labelledby", heading.id);
      root.append(heading);
    }
    if (description) {
      const detail = doc.createElement("p");
      detail.className = "cui-card-description";
      detail.textContent = description;
      root.append(detail);
    }
    const body = doc.createElement("div");
    body.className = "cui-card-body";
    if (content != null) body.append(content);
    root.append(body);
    if (footer != null) {
      const bottom = doc.createElement("footer");
      bottom.className = "cui-card-footer";
      bottom.append(footer);
      root.append(bottom);
    }
    host.replaceChildren(root);
    return {
      element: root, body,
      setContent(next) { body.replaceChildren(next); },
      destroy() { root.remove(); },
    };
  };
})();
