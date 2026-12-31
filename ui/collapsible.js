(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryCollapsible = function CapillaryCollapsible(host, options) {
    const { label, content, open = false, onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-collapsible";
    const button = doc.createElement("button");
    button.className = "cui-collapsible-trigger";
    button.type = "button";
    button.textContent = label;
    const body = doc.createElement("div");
    body.className = "cui-collapsible-body";
    body.id = "cui-collapsible-" + ++sequence;
    body.hidden = !open;
    if (content != null) body.append(content);
    button.setAttribute("aria-controls", body.id);
    button.setAttribute("aria-expanded", String(!body.hidden));
    root.append(button, body);
    host.replaceChildren(root);
    let destroyed = false;
    function setOpen(next) {
      if (destroyed || next === !body.hidden) return;
      if (!next && body.matches(":focus-within")) button.focus();
      body.hidden = !next;
      button.setAttribute("aria-expanded", String(next));
      onChange?.(next);
    }
    function toggle() { setOpen(body.hidden); }
    button.onclick = toggle;
    return {
      element: root, body, setOpen, toggle,
      get open() { return !body.hidden; },
      setContent(next) { body.replaceChildren(next); },
      focus() { button.focus(); },
      destroy() {
        destroyed = true;
        button.onclick = null;
        root.remove();
      },
    };
  };
})();
