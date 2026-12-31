globalThis.CapillaryEmptyState = function CapillaryEmptyState(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("div");
  element.className = "cui-empty-state";
  element.tabIndex = -1;
  const icon = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 32 32");
  icon.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(icon.namespaceURI, "path");
  icon.append(path);
  const paths = {
    inbox: "M4 17l4-10h16l4 10v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 17h7l2 4h6l2-4h7",
    search: "M22 14a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0M20 20l7 7",
    folder: "M4 9a2 2 0 0 1 2-2h7l3 3h10a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 14h24",
  };
  const status = doc.createElement("div");
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");
  const title = doc.createElement("strong");
  const description = doc.createElement("div");
  status.append(title, description);
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "cui-button cui-primary";
  element.append(icon, status, button);
  let action;

  function set(next) {
    const { icon = "inbox" } = next;
    if (!Object.hasOwn(paths, icon)) throw new RangeError("Unknown empty state icon.");
    path.setAttribute("d", paths[icon]);
    title.textContent = next.title ?? "Nothing here yet";
    description.textContent = next.description ?? "";
    action = next.action;
    if (!action && doc.activeElement === button) element.focus();
    button.hidden = !action;
    button.textContent = action?.label ?? "";
  }
  function run() { action?.run(control); }
  const control = {
    element, set,
    destroy() {
      button.removeEventListener("click", run);
      element.remove();
    },
  };
  set(options);
  button.addEventListener("click", run);
  host.replaceChildren(element);
  return control;
};
