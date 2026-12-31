// Coalesce simultaneous requests with identical content. Retry after rejection.
export function notifier(desktop = capillary) {
  const pending = new Map();
  return (message, title = desktop.app.name) => {
    if (typeof title !== "string" || !title.trim() || typeof message !== "string")
      throw new TypeError("Expected a title and message");
    const key = JSON.stringify([title, message]);
    if (!pending.has(key)) {
      const request = desktop.notifications.show(title, message).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return pending.get(key);
  };
}
