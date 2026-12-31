globalThis.CapillaryStatusBar = function CapillaryStatusBar(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("div");
  element.className = "cui-status-bar";
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", options.label ?? "Status");
  element.tabIndex = -1;
  const status = doc.createElement("div");
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");
  const mark = doc.createElement("span");
  mark.setAttribute("aria-hidden", "true");
  const text = doc.createElement("span");
  const items = doc.createElement("div");
  status.append(mark, text);
  element.append(status, items);
  const marks = { neutral: "", success: "✓", warning: "⚠", danger: "!" };
  let entries = [];

  function setMessage(message, tone = "neutral") {
    if (!Object.hasOwn(marks, tone)) throw new RangeError("Unknown status tone.");
    if (status.dataset.tone === tone && text.textContent === message) return;
    status.dataset.tone = tone;
    mark.textContent = marks[tone];
    text.textContent = message;
  }

  function setItems(next) {
    const focused = Array.from(items.children).indexOf(doc.activeElement);
    entries = next.slice();
    items.replaceChildren(...entries.map(({ label, run }, index) => {
      const part = doc.createElement(run ? "button" : "span");
      if (run) {
        part.type = "button";
        part.dataset.index = index;
      }
      part.textContent = label;
      return part;
    }));
    if (focused >= 0) {
      const replacement = items.children[focused];
      (replacement?.matches("button") ? replacement : element).focus();
    }
  }

  function click(event) {
    const button = event.target.closest("button");
    if (button?.parentNode === items) entries[button.dataset.index].run(control);
  }
  const control = {
    element, setMessage, setItems,
    get message() { return text.textContent; },
    destroy() {
      items.removeEventListener("click", click);
      element.remove();
    },
  };
  setMessage(options.message ?? "Ready", options.tone);
  setItems(options.items ?? []);
  items.addEventListener("click", click);
  host.replaceChildren(element);
  return control;
};
