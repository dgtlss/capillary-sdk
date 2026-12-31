// The host registers desktop.shortcuts at startup. Blood forwards approved IDs.
export function onShortcut(id, handler, desktop = capillary) {
  if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(id) ||
      typeof handler !== "function")
    throw new TypeError("Expected a menu ID and shortcut handler");
  return desktop.on("shortcut", value => {
    if (value === id) return handler();
  });
}

export function shortcutLabel({ key, shift = false }, platform = capillary.app.platform) {
  if (typeof key !== "string" || !/^[a-z]$/.test(key) || typeof shift !== "boolean")
    throw new TypeError("Expected a lowercase letter and optional Shift flag");
  const letter = key.toUpperCase();
  if (platform === "macos") return (shift ? "⌥⇧⌘" : "⌥⌘") + letter;
  if (platform === "windows") return (shift ? "Ctrl+Alt+Shift+" : "Ctrl+Alt+") + letter;
  throw new RangeError("Global shortcuts require macOS or Windows");
}
