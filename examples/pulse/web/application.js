// One lazy service scope per document or route. Factories are synchronous.
export function scope(factories) {
  const providers = new Map(Object.entries(factories));
  const instances = new Map(), pending = new Set();
  let closed = false;
  function get(key) {
    if (closed) throw new Error("Service scope is closed");
    if (instances.has(key)) return instances.get(key);
    if (pending.has(key)) throw new Error("Circular dependency at " + key);
    if (!providers.has(key)) throw new Error("Unknown service " + key);
    pending.add(key);
    try {
      const value = providers.get(key)(get);
      instances.set(key, value);
      return value;
    } finally { pending.delete(key); }
  }
  function dispose() {
    if (closed) return;
    if (pending.size) throw new Error("Cannot dispose during service construction");
    closed = true;
    const errors = [];
    for (const value of [...instances.values()].reverse()) {
      try { value?.dispose?.(); } catch (error) { errors.push(error); }
    }
    instances.clear();
    if (errors.length) throw new AggregateError(errors, "Service disposal failed");
  }
  return Object.freeze({get, dispose});
}

// Only declared names can navigate. No remote URLs or dynamically loaded code.
export function router(routes, fallback, host = window) {
  const views = new Map(Object.entries(routes));
  if (!views.has(fallback) || [...views.keys()].some(key => !/^[a-z][a-z0-9_-]*$/i.test(key)))
    throw new TypeError("Invalid route declaration");
  let current, cleanup, closed = false;
  function render() {
    const hash = host.location.hash.slice(1);
    const key = views.has(hash) ? hash : fallback;
    if (current === key || closed) return;
    const previous = cleanup;
    cleanup = current = undefined;
    previous?.();
    const result = views.get(key)();
    if (result != null && typeof result !== "function") throw new TypeError("Expected a route cleanup function");
    cleanup = result;
    current = key;
  }
  render();
  host.addEventListener("hashchange", render);
  return Object.freeze({
    navigate(key) {
      if (closed || !views.has(key)) throw new Error("Unavailable route " + key);
      host.location.hash = key;
      render();
    },
    dispose() {
      if (closed) return;
      closed = true;
      host.removeEventListener("hashchange", render);
      cleanup?.();
    },
  });
}

// Persist a small, explicitly selected snapshot. Keep writes ordered even if
// the underlying store resolves asynchronously or a previous write fails.
export function checkpoint(key, version, validate, store = globalThis.capillary.store) {
  if (!Number.isSafeInteger(version) || version < 1 || typeof validate !== "function")
    throw new TypeError("A positive schema version and validator are required");
  let tail = Promise.resolve();
  function queue(action) {
    const next = tail.then(action);
    tail = next.catch(() => {});
    return next;
  }
  return Object.freeze({
    restore() {
      return queue(async () => {
        const item = await store.get(key);
        return item?.version === version && validate(item.value) ? item.value : null;
      });
    },
    async save(value) {
      const snapshot = JSON.parse(JSON.stringify(value));
      if (!validate(snapshot)) throw new TypeError("Invalid checkpoint");
      await queue(() => store.set(key, {version, value: snapshot}));
    },
    clear() { return queue(async () => { await store.remove(key); }); }
  });
}
