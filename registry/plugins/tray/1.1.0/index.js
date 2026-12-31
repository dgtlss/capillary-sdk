// Blood forwards selected .Menu IDs to this window with ui.emit("main", "tray", req.name).
export function onTray(actions, desktop = capillary) {
  const handlers = new Map(Object.entries(actions));
  for (const [id, handler] of handlers) {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(id) || typeof handler !== "function")
      throw new TypeError("Expected a menu ID and function");
  }
  return desktop.on("tray", id => handlers.get(id)?.());
}
