// One queue per clipboard bridge. A stale timeout must never clear a later copy,
// even when another controller copied exactly the same text.
const boards = new WeakMap();

export function secureClipboard(desktop = capillary) {
  const board = desktop.clipboard;
  if (!boards.has(board)) boards.set(board, { tail: Promise.resolve(), current: null });
  const state = boards.get(board);
  let active;
  let disposal;

  function enqueue(operation) {
    const result = state.tail.then(operation);
    state.tail = result.catch(() => {});
    return result;
  }

  function finish(entry, status) {
    clearTimeout(entry.timer);
    globalThis.removeEventListener?.("pagehide", dispose);
    entry.text = "";
    entry.resolve(status);
    active = null;
    state.current = null;
    return status;
  }

  async function clearEntry(entry) {
    if (!entry || state.current !== entry) return "idle";
    try {
      if (await board.readText() !== entry.text) return finish(entry, "changed");
      await board.writeText("");
      return finish(entry, "cleared");
    } catch {
      // A failed read must never trigger a blind write or a later retry.
      return finish(entry, "failed");
    }
  }

  function clear() {
    return enqueue(() => clearEntry(active));
  }

  function dispose() {
    disposal ??= clear();
    return disposal;
  }

  async function copy(text, timeoutMs = 30000) {
    if (disposal) throw new Error("Clipboard controller disposed");
    if (typeof text !== "string" || !text || text.includes("\0") || /[\uD800-\uDFFF]/u.test(text))
      throw new TypeError("Expected nonempty Unicode text without NUL");
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000)
      throw new RangeError("Expected a timeout of 1–300000 milliseconds");

    return enqueue(async () => {
      if (disposal) throw new Error("Clipboard controller disposed");
      globalThis.addEventListener?.("pagehide", dispose);
      try {
        // Check the read grant before placing sensitive data on a write-only clipboard.
        await board.readText();
        if (disposal) throw new Error("Clipboard controller disposed");
        await board.writeText(text);
      } catch (error) {
        if (!active) globalThis.removeEventListener?.("pagehide", dispose);
        throw error;
      }
      state.current?.supersede();
      const entry = { text, supersede: () => finish(entry, "superseded") };
      const done = new Promise(resolve => { entry.resolve = resolve; });
      state.current = active = entry;
      entry.timer = setTimeout(() => enqueue(() => clearEntry(entry)), timeoutMs);
      globalThis.addEventListener?.("pagehide", dispose);
      return Object.freeze({ done });
    });
  }

  return Object.freeze({ copy, clear, dispose });
}
