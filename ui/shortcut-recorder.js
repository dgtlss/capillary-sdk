globalThis.CapillaryShortcutRecorder = function CapillaryShortcutRecorder(host, options) {
  "use strict";
  const { label = "Shortcut", value = "", onChange } = options;
  const events = new AbortController();
  const { signal } = events;
  const root = document.createElement("div");
  root.className = "cui-shortcut-recorder";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const title = document.createElement("strong");
  title.textContent = label;
  const record = document.createElement("button"), clear = document.createElement("button");
  record.type = clear.type = "button";
  record.className = clear.className = "cui-button";
  const keys = document.createElement("kbd");
  record.append(keys);
  clear.textContent = "Clear";
  clear.setAttribute("aria-label", "Clear " + label);
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  root.append(title, record, clear, status);
  let current = value, recording = false;

  function render() {
    record.setAttribute("aria-pressed", String(recording));
    record.setAttribute("aria-label", recording ? "Press keys or cancel recording for " + label :
      "Record shortcut for " + label + (current ? ", " + current : ""));
    keys.textContent = recording ? "Press keys…" : current || "Record shortcut";
    clear.disabled = !current;
    status.textContent = recording ? "Press a shortcut or Escape to cancel." : "";
  }
  function cancel() {
    if (!recording) return;
    recording = false;
    render();
  }
  function start() {
    if (signal.aborted) return;
    recording = true;
    render();
    record.focus();
  }
  function set(next, notify = false) {
    if (signal.aborted) return;
    if (typeof next !== "string") throw new TypeError("Expected a shortcut string.");
    const changed = current !== next;
    current = next;
    recording = false;
    render();
    if (notify && changed) {
      status.textContent = current ? "Recorded " + current : "Shortcut cleared";
      onChange?.(current);
    }
  }
  record.addEventListener("click", () => recording ? cancel() : start(), { signal });
  clear.addEventListener("click", () => { record.focus(); set("", true); }, { signal });
  record.addEventListener("blur", cancel, { signal });
  record.addEventListener("keydown", e => {
    if (!recording || e.isComposing || e.key === "Tab") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.key === "Escape") return cancel();
    if (["Alt", "AltGraph", "Control", "Meta", "Shift", "CapsLock", "NumLock", "Fn",
      "Dead", "Process", "Unidentified"].includes(e.key)) return;
    const modifiers = [];
    if (e.ctrlKey) modifiers.push("Ctrl");
    if (e.altKey) modifiers.push("Alt");
    if (e.shiftKey) modifiers.push("Shift");
    if (e.metaKey) modifiers.push("Meta");
    const key = e.key === " " ? "Space" : e.key === "+" ? "Plus" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
    set([...modifiers, key].join("+"), true);
  }, { signal });
  render();
  host.replaceChildren(root);
  return {
    get value() { return current; },
    get recording() { return recording; },
    start, cancel, set: next => set(next),
    destroy() { events.abort(); recording = false; root.remove(); }
  };
};
