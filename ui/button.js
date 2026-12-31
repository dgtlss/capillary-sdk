globalThis.CapillaryButton = function CapillaryButton(host, options) {
  "use strict";
  const { variant = "default", type = "button", name, value, busyLabel, onClick } = options;
  let { label, busy = false, disabled = false } = options;
  if (!["default", "primary", "danger", "quiet"].includes(variant)) throw new RangeError("Unknown button variant.");
  if (!["button", "submit", "reset"].includes(type)) throw new RangeError("Unknown button type.");

  const element = host.ownerDocument.createElement("button");
  element.className = "cui-button cui-action";
  if (variant !== "default") element.classList.add("cui-" + variant);
  element.type = type;
  if (name !== undefined) element.name = name;
  if (value !== undefined) element.value = value;

  function render() {
    element.textContent = busy && busyLabel ? busyLabel : label;
    element.disabled = disabled || busy;
    if (busy) element.setAttribute("aria-busy", "true");
    else element.removeAttribute("aria-busy");
  }
  function click(event) {
    if (!element.matches(":disabled")) onClick(event);
  }
  if (onClick) element.addEventListener("click", click);
  render();
  host.replaceChildren(element);
  return {
    element,
    setLabel(text) { label = text; render(); },
    setBusy(next) { busy = next; render(); },
    setDisabled(next) { disabled = next; render(); },
    focus() { element.focus(); },
    destroy() {
      element.removeEventListener("click", click);
      element.remove();
    },
  };
};
