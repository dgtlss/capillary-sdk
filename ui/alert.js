globalThis.CapillaryAlert = function CapillaryAlert(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("div");
  element.className = "cui-alert";
  element.tabIndex = -1;
  const icon = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(icon.namespaceURI, "path");
  icon.append(path);
  const paths = {
    info: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 11v5M12 8v.1",
    success: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M8 12l3 3 5-6",
    warning: "M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 10v4M12 17v.1",
    danger: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v6M12 16v.1",
  };
  const body = doc.createElement("div");
  const text = doc.createElement("div");
  text.setAttribute("aria-atomic", "true");
  const kind = doc.createElement("span");
  kind.className = "cui-sr-only";
  const heading = doc.createElement("strong");
  const detail = doc.createElement("div");
  text.append(kind, heading, detail);
  const action = doc.createElement("button");
  action.type = "button";
  action.className = "cui-button";
  const close = doc.createElement("button");
  close.type = "button";
  close.className = "cui-alert-close";
  close.setAttribute("aria-label", "Dismiss");
  close.textContent = "×";
  body.append(text, action);
  element.append(icon, body, close);
  let current, previous;

  function remember(event) {
    if (!element.contains(event.relatedTarget)) previous = event.relatedTarget;
  }
  function dismiss() {
    if (element.hidden) return;
    const focused = element.contains(doc.activeElement);
    element.hidden = true;
    if (focused && previous?.isConnected) previous.focus();
    current.onDismiss?.();
  }
  function set(next) {
    const { tone = "info", title, message, dismissible } = next;
    if (!Object.hasOwn(paths, tone)) throw new RangeError("Unknown alert tone.");
    current = next;
    const focused = doc.activeElement;
    element.hidden = false;
    element.dataset.tone = tone;
    path.setAttribute("d", paths[tone]);
    text.setAttribute("role", tone === "danger" ? "alert" : "status");
    kind.textContent = tone[0].toUpperCase() + tone.slice(1) + ". ";
    heading.textContent = title ?? "";
    detail.textContent = message || (title ? "" : "New notification");
    action.hidden = !next.action;
    action.textContent = next.action?.label ?? "";
    close.hidden = !dismissible;
    if ((focused === action || focused === close) && focused.hidden) element.focus();
  }
  function run() { current.action?.run(control); }
  function show() { element.hidden = false; }
  const control = {
    element, set, dismiss, show,
    destroy() {
      element.removeEventListener("focusin", remember);
      action.removeEventListener("click", run);
      close.removeEventListener("click", dismiss);
      element.remove();
    },
  };
  set(options);
  element.addEventListener("focusin", remember);
  action.addEventListener("click", run);
  close.addEventListener("click", dismiss);
  host.replaceChildren(element);
  return control;
};
