(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryFieldset = function CapillaryFieldset(host, options) {
    const { legend, hint, content, disabled } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("fieldset");
    root.className = "cui-fieldset";
    root.disabled = !!disabled;
    const caption = doc.createElement("legend");
    caption.textContent = legend;
    root.append(caption);
    if (hint) {
      const detail = doc.createElement("div");
      detail.id = "cui-fieldset-hint-" + ++sequence;
      detail.className = "cui-fieldset-hint";
      detail.textContent = hint;
      root.setAttribute("aria-describedby", detail.id);
      root.append(detail);
    }
    const body = doc.createElement("div");
    body.className = "cui-fieldset-body";
    if (content != null) body.append(content);
    root.append(body);
    host.replaceChildren(root);
    return {
      element: root, body,
      get disabled() { return root.disabled; },
      setDisabled(next) { root.disabled = next; },
      setContent(next) { body.replaceChildren(next); },
      destroy() { root.remove(); },
    };
  };
})();
