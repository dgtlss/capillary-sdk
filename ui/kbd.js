globalThis.CapillaryKbd = function CapillaryKbd(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("kbd");
  element.className = "cui-kbd";
  const spoken = doc.createElement("span");
  spoken.className = "cui-sr-only";
  const keys = doc.createElement("span");
  keys.setAttribute("aria-hidden", "true");
  element.append(spoken, keys);
  const root = host.closest(".cui") ?? doc.documentElement;
  const aliases = new Map([
    ["cmdorctrl", "mod"], ["commandorcontrol", "mod"], ["ctrl", "control"],
    ["command", "meta"], ["cmd", "meta"], ["option", "alt"], ["esc", "escape"],
    ["return", "enter"], ["plus", "+"],
  ]);
  // Each entry has a spoken name, a keycap and an optional macOS glyph.
  const names = new Map([
    ["control", ["Control", "Ctrl", "⌃"]], ["shift", ["Shift", "Shift", "⇧"]],
    ["alt", ["Alt", "Alt", "⌥"]], ["meta", ["Meta", "Meta", "⌘"]],
    ["enter", ["Enter", "Enter", "↩"]], ["backspace", ["Backspace", "Backspace", "⌫"]],
    ["escape", ["Escape", "Esc", "⎋"]], ["tab", ["Tab", "Tab", "⇥"]],
    ["arrowup", ["Up arrow", "↑"]], ["arrowdown", ["Down arrow", "↓"]],
    ["arrowleft", ["Left arrow", "←"]], ["arrowright", ["Right arrow", "→"]],
    ["+", ["Plus", "+"]],
  ]);
  let shortcut;
  function render() {
    const platform = options.platform ?? root.dataset.platform ?? globalThis.capillary?.app?.platform;
    const mac = platform === "macos";
    const words = [];
    keys.replaceChildren();
    for (const key of shortcut) {
      const raw = key.toLowerCase();
      let id = aliases.get(raw) ?? raw;
      if (id === "mod") id = mac ? "meta" : "control";
      const text = key.length === 1 ? key.toUpperCase() : key;
      let [name, cap, symbol] = names.get(id) ?? [text, text];
      if (mac && id === "meta") name = "Command";
      if (mac && id === "alt") name = "Option";
      if (platform === "windows" && id === "meta") name = cap = "Win";
      if (!mac && words.length) keys.append("+");
      words.push(name);
      const part = doc.createElement("kbd");
      part.textContent = mac && symbol ? symbol : cap;
      keys.append(part);
    }
    spoken.textContent = words.join(" plus ");
  }

  function set(next) {
    const parts = (typeof next === "string" ? next.split("+") : next).map(key => key.trim());
    if (!parts.length || parts.some(key => !key)) throw new RangeError("Expected nonempty shortcut keys.");
    shortcut = parts;
    render();
  }
  set(options.shortcut ?? "Mod+K");
  const observer = new MutationObserver(render);
  if (!options.platform) observer.observe(root, { attributes: true, attributeFilter: ["data-platform"] });
  host.replaceChildren(element);
  return { element, set, destroy() { observer.disconnect(); element.remove(); } };
};
