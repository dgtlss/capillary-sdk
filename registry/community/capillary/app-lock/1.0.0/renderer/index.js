export function appLock({ reason, idleMs = 300000, onChange = () => {} }, desktop = globalThis.capillary) {
  if (typeof reason !== "string" || !reason.trim() || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(reason)
      || new TextEncoder().encode(reason).length > 256)
    throw new TypeError("Expected a single-line reason of 1–256 UTF-8 bytes");
  if (!Number.isInteger(idleMs) || idleMs < 1 || idleMs > 2147483647)
    throw new RangeError("Expected idleMs from 1 to 2147483647");
  if (typeof onChange !== "function") throw new TypeError("Expected an onChange handler");
  const host = desktop?.presence;
  if (!host || !["macos", "windows"].includes(desktop?.app?.platform))
    throw new Error("App Lock requires a supported host with UserPresence");

  let locked = true, disposed = false, pending = false;
  let generation = 0, lastWall, lastTick, timer;

  function lock(cause) {
    ++generation; // Also invalidate verification when already locked.
    clearTimeout(timer);
    if (locked) return;
    locked = true;
    onChange(true, cause);
  }

  function reset() {
    lastWall = Date.now();
    lastTick = performance.now();
  }

  // Recheck on every access and before extending the deadline. Webviews
  // can throttle timers and monotonic clocks can pause during sleep.
  function remaining() {
    const wall = Date.now() - lastWall;
    const tick = performance.now() - lastTick;
    return wall < 0 || tick < 0 ? 0 : idleMs - Math.max(wall, tick);
  }

  function isLocked() {
    if (!locked && remaining() <= 0) lock("idle");
    return locked;
  }

  function expire() {
    if (locked) return;
    const left = remaining();
    if (left <= 0) lock("idle");
    else timer = setTimeout(expire, Math.ceil(left));
  }

  function activity(event) {
    if (event.isTrusted && !event.repeat && !isLocked()) reset();
  }

  async function unlock() {
    if (disposed || pending || document.hidden) return false;
    if (!isLocked()) return true;
    pending = true;
    const attempt = generation;
    reset();
    try {
      if ((await host.verify(reason)) !== true || attempt !== generation || document.hidden || remaining() <= 0)
        return false;
      reset();
      locked = false;
      timer = setTimeout(expire, idleMs);
      try { onChange(false, "verified"); }
      catch (error) { lock("manual"); throw error; }
      return !isLocked();
    } finally {
      pending = false;
    }
  }

  const events = new AbortController();
  const options = { capture: true, passive: true, signal: events.signal };
  const unsubscribe = host.onPowerChange(event => lock(event === "suspend" ? "suspend" : "resume"));
  for (const event of ["pointerdown", "pointermove", "keydown", "wheel"])
    document.addEventListener(event, activity, options);
  document.addEventListener("visibilitychange", () => { if (document.hidden) lock("hidden"); }, options);
  globalThis.addEventListener("pagehide", () => lock("hidden"), options);

  return Object.freeze({
    get locked() { return isLocked(); },
    lock: () => lock("manual"),
    unlock,
    dispose() {
      if (disposed) return;
      disposed = true;
      events.abort();
      unsubscribe();
      lock("disposed");
    },
  });
}
