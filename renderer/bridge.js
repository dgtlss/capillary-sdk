// The native host calls this installer at document start with trusted metadata.
((metadata) => {
  "use strict";
  const transport = metadata.transport ?? globalThis.webkit.messageHandlers.capillary;
  const prefix = metadata.token ? metadata.token + "\n" : "";
  const listeners = new Map();
  const identifier = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;
  let encoder;

  class CapillaryError extends Error {
    constructor(code, message) {
      super(message);
      this.name = "CapillaryError";
      this.code = code;
    }
  }

  function validate(name) {
    if (typeof name !== "string" || !identifier.test(name)) {
      throw new CapillaryError("invalid_argument", "Invalid command or event name.");
    }
  }

  function encode(value) {
    if (value === null) return "null";
    if (typeof value === "boolean" || Number.isSafeInteger(value)) return String(value);
    try {
      const text = JSON.stringify(value);
      if (typeof text === "string") return text;
    } catch { /* Circular values and BigInts are outside the protocol. */ }
    throw new CapillaryError("invalid_argument", "Expected a JSON value.");
  }

  // The macOS host supplies this window's granted, generated field getters.
  // Inspector transports continue to trace the ordinary string protocol.
  const scalarReads = metadata.scalarReads && !metadata.transport
    ? new Map(metadata.scalarReads.map((name, index) => [name, index])) : null;

  async function invoke(name, payload = null) {
    const scalar = payload === null ? scalarReads?.get(name) : undefined;
    if (scalar === undefined) validate(name);
    const json = payload === null ? "null" : encode(payload);
    if (json.length > 1048576 || (json.length > 349525 && (encoder ??= new TextEncoder()).encode(json).length > 1048576)) {
      throw new CapillaryError("too_large", "Request exceeds 1 MiB.");
    }
    let reply;
    try {
      const result = await transport.postMessage(scalar ?? (prefix + name + "\n" + json));
      if (scalar !== undefined && (typeof result === "boolean" || Number.isSafeInteger(result))) return result;
      reply = JSON.parse(result);
    } catch (cause) {
      throw new CapillaryError("transport", cause?.message || "The desktop host is unavailable.");
    }
    if (reply?.ok === true) return reply.value;
    throw new CapillaryError(reply?.error?.code || "protocol", reply?.error?.message || "Invalid native reply.");
  }

  function validateBatchName(name) {
    validate(name);
    if (name.startsWith("cap.")) throw new CapillaryError("forbidden", "Only app commands may be batched.");
  }

  function sendBatch(commands, format) {
    const size = Array.isArray(commands) ? commands.length : 0;
    if (!Number.isInteger(size) || size < 1 || size > 64) {
      throw new CapillaryError("invalid_argument", "Expected 1 to 64 commands.");
    }
    // Keep bare names until an argument actually needs an envelope. Preserve
    // the order of repeated handlers even when all their names are identical.
    const entries = [];
    let bare = true;
    for (let i = 0; i < size; ++i) {
      const entry = format(commands[i]);
      if (typeof entry !== "string") bare = false;
      entries.push(entry);
    }
    if (commands.length !== size) throw new CapillaryError("invalid_argument", "Invalid batch length.");
    if (!bare) {
      for (let i = 0; i < size; ++i) {
        if (typeof entries[i] === "string") entries[i] = {name: entries[i], data: "null"};
      }
      return invokeBatch(entries, size);
    }
    const name = entries[0];
    // Only a generated field getter can supply a shared snapshot.
    if (scalarReads?.has(name) && entries.every(n => n === name)) {
      return invoke(name).then(value => entries.map(() => ({ ok: true, value })), error => {
        if (error.code !== "range") throw error;
        return entries.map(() => ({ ok: false, error: { code: error.code, message: error.message } }));
      });
    }
    // Valid identifiers never contain spaces.
    return invokeBatch(entries.join(" "), size);
  }

  async function invokeBatch(payload, size) {
    if (size === 1) return invoke("cap.batch", payload);
    const {items, errors} = await invoke("cap.values", payload) ?? {};
    const invalid = () => new CapillaryError("protocol", "Invalid batch reply.");
    if (!Array.isArray(items) || items.length !== size || !Array.isArray(errors)) throw invalid();
    let next = 0;
    for (let i = 0; i < size; ++i) {
      if (i === errors[next]) {
        if (items[i]?.ok !== false || !items[i].error) throw invalid();
        ++next;
      } else items[i] = {ok: true, value: items[i]};
    }
    if (next !== errors.length) throw invalid();
    return items;
  }

  function batchEntry(name, value) {
    return value === null || value === undefined ? name : { name, data: encode(value) };
  }

  async function batch(commands) {
    return sendBatch(commands, call => {
      if (!Array.isArray(call) || call.length < 1 || call.length > 2) {
        throw new CapillaryError("invalid_argument", "Expected [name, payload?].");
      }
      const name = call[0];
      validateBatchName(name);
      return batchEntry(name, call.length === 2 ? call[1] : null);
    });
  }

  function reader(names) {
    if (!Array.isArray(names) || !names.length) throw new CapillaryError("invalid_argument", "Expected read commands.");
    const allowed = new Set(names);
    for (const name of allowed) validateBatchName(name);
    let queue;
    async function flush(group) {
      if (queue === group) queue = undefined;
      try {
        const replies = await sendBatch(group, item => item.command);
        if (!Array.isArray(replies) || replies.length !== group.length) {
          throw new CapillaryError("protocol", "Invalid batch reply.");
        }
        for (const [index, item] of group.entries()) {
          const reply = replies[index];
          if (reply?.ok === true && Object.hasOwn(reply, "value")) item.resolve(reply.value);
          else item.reject(new CapillaryError(reply?.error?.code || "protocol", reply?.error?.message || "Invalid read reply."));
        }
      } catch (error) {
        for (const item of group) item.reject(error);
      }
    }
    return (name, value = null) => new Promise((resolve, reject) => {
      validate(name);
      if (!allowed.has(name)) throw new CapillaryError("forbidden", "Command is not in this reader.");
      // Capture the payload now, before user code can mutate it during the delay.
      const command = batchEntry(name, value);
      if (!queue || queue.length === 64) {
        const group = queue = [];
        Promise.resolve().then(() => flush(group));
      }
      queue.push({ command, resolve, reject });
    });
  }

  const channels = new Map();
  const frozen = json => JSON.parse(json, (_, value) => Object.freeze(value));
  const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const cancelled = () => new CapillaryError("cancelled", "State handle disposed.");

  function source(key) {
    validate(key);
    if (key.length > 54) throw new CapillaryError("invalid_argument", "State key exceeds 54 characters.");
    const read = () => invoke("cap.state.read", key);
    function live(commands) {
      if (!channels.has(key)) channels.set(key, channel(key, read));
      return channels.get(key).open(commands);
    }
    return { live, read };
  }

  function state(key) {
    const { live, read } = source(key);
    return Object.freeze({
      live: () => live(),
      async get() {
        const entry = await read();
        return entry === null ? undefined : JSON.parse(entry.json);
      },
      subscribe(handler, onError = console.error) {
        if (typeof handler !== "function" || typeof onError !== "function") throw new TypeError("Expected state callbacks.");
        const handle = live();
        // Preserve independent mutable values for the original callback API.
        handle.subscribe(value => handler(JSON.parse(encode(value))), onError);
        return handle.dispose;
      },
    });
  }

  function signal(key, bindings = {}) {
    if (!record(bindings)) throw new TypeError("Expected command bindings.");
    const commands = Object.entries(bindings);
    for (const [name, predict] of commands) {
      validateBatchName(name);
      if (["value", "ready", "version", "subscribe", "dispose", "then", "__proto__"].includes(name) ||
          (predict !== null && typeof predict !== "function")) throw new TypeError("Invalid command binding.");
    }
    return source(key).live(commands);
  }

  function channel(key, read) {
    const handles = new Set(), writes = [];
    let version = 0, target = 0, snapshot, base, value, loaded = false, reading = false;
    async function report(sub, error) {
      try { await sub.onError(error); } catch (cause) { console.error(cause); }
    }
    async function notify(sub) {
      try { await sub.handler(sub.current()); }
      catch (error) { if (sub.group.has(sub)) report(sub, error); }
    }
    function emit(local, error) {
      for (const h of [...handles]) {
        if (local && !h.signal) continue;
        for (const sub of [...h.group]) {
          if (h.group.has(sub)) error ? report(sub, error) : notify(sub);
        }
      }
    }
    function update(entry) {
      if (entry === null) return;
      const invalid = () => new CapillaryError("protocol", "Invalid state entry.");
      if (entry?.key !== key || !Number.isSafeInteger(entry.version) || entry.version < 1) throw invalid();
      if (entry.version <= version) return;
      if (typeof entry.json === "string") {
        snapshot = frozen(entry.json);
      } else {
        if (typeof entry.patch !== "string" || entry.base !== entry.version - 1) throw invalid();
        if (entry.base !== version || !record(snapshot)) {
          target = Math.max(target, entry.version);
          sync();
          return;
        }
        const patch = frozen(entry.patch);
        if (!record(patch)) throw invalid();
        snapshot = Object.freeze({ ...snapshot, ...patch });
      }
      version = entry.version;
      // A publication supersedes speculation. An echo of the first edit
      // leaves later edits visible, even if its command reply is delayed.
      if (writes.length) {
        const json = encode(snapshot);
        if (encode(writes[0].value) === json) writes.shift();
        else if (encode(base) !== json) writes.length = 0;
      }
      base = snapshot;
      value = writes.length ? writes.at(-1).value : snapshot;
      emit(false);
    }
    async function sync() {
      if (reading) return;
      reading = true;
      try {
        // One more read if a patch outran the request already in flight.
        do {
          const requested = target, entry = await read();
          if (!handles.size) return;
          if (entry !== null && typeof entry?.json !== "string") throw new CapillaryError("protocol", "Invalid snapshot.");
          update(entry);
          if (version < requested) throw new CapillaryError("protocol", "Missing state version.");
        } while (version < target);
        loaded = true;
        for (const h of handles) h.resolve();
      } catch (error) {
        emit(false, error);
        if (!loaded) for (const h of handles) h.dispose(error);
      } finally { reading = false; }
    }
    const off = on("cap.state." + key, entry => {
      try { update(entry); } catch (error) { emit(false, error); }
    });
    function close() {
      for (const h of handles) h.dispose();
    }
    globalThis.addEventListener?.("pagehide", close, { once: true });

    function open(commands) {
      const group = new Set();
      const h = { group, signal: !!commands, dispose };
      const current = () => commands ? value : snapshot;
      const ready = new Promise((resolve, reject) => { h.resolve = resolve; h.reject = reject; });
      ready.catch(() => {});
      handles.add(h);
      if (loaded) h.resolve();
      else sync();
      function dispose(error) {
        if (!handles.delete(h)) return;
        group.clear();
        h.reject(error || cancelled());
        if (!handles.size) {
          channels.delete(key);
          off();
          globalThis.removeEventListener?.("pagehide", close);
          value = base = snapshot = undefined;
          writes.length = 0;
        }
      }
      const handle = {
        ready, dispose: () => dispose(),
        get version() { return handles.has(h) ? version : 0; },
        get [commands ? "value" : "current"]() { return handles.has(h) ? current() : undefined; },
        subscribe(handler, onError = console.error) {
          if (!handles.has(h)) throw cancelled();
          if (typeof handler !== "function" || typeof onError !== "function") throw new TypeError("Expected state callbacks.");
          const sub = { handler, onError, current, group };
          group.add(sub);
          if (current() !== undefined) notify(sub);
          return () => { group.delete(sub); };
        },
      };
      for (const [name, predict] of commands ?? []) handle[name] = async payload => {
        const input = payload === undefined ? undefined : frozen(encode(payload));
        if (!loaded) await ready;
        if (!handles.has(h)) throw cancelled();
        if (!predict || !version) return invoke(name, input);
        const apply = current => frozen(encode(predict(current, input)));
        const edit = { apply, value: apply(value) };
        writes.push(edit);
        value = edit.value;
        const reply = invoke(name, input);
        emit(true);
        try {
          return await reply;
        } catch (error) {
          const index = writes.indexOf(edit);
          if (index >= 0) {
            writes.splice(index, 1);
            value = index ? writes[index - 1].value : base;
            for (const later of writes.slice(index)) {
              try { value = later.value = later.apply(value); }
              catch (cause) { later.value = value; emit(true, cause); }
            }
            emit(true);
          }
          throw error;
        } finally {
          // Keep later successes replayable until older writes settle.
          edit.done = true;
          if (writes.length && writes.every(item => item.done)) {
            base = value;
            writes.length = 0;
          }
        }
      };
      return Object.freeze(handle);
    }
    return { open };
  }

  function on(event, handler) {
    validate(event);
    if (typeof handler !== "function") throw new TypeError("Expected an event handler.");
    if (!listeners.has(event)) listeners.set(event, new Set());
    const group = listeners.get(event);
    const subscription = (value) => handler(value);
    group.add(subscription);
    return () => {
      group.delete(subscription);
      if (!group.size && listeners.get(event) === group) listeners.delete(event);
    };
  }

  function once(event, handler) {
    if (typeof handler !== "function") throw new TypeError("Expected an event handler.");
    const off = on(event, (data) => { off(); handler(data); });
    return off;
  }

  function deliver(event, json) {
    const group = listeners.get(event);
    if (!group) return;
    const value = JSON.parse(json);
    for (const handler of [...group]) {
      try { handler(value); } catch (error) { console.error(error); }
    }
  }

  // Share one queue per key across settings handles in the same document.
  const pending = new Map();
  function settings(key, { defaults, version = 1, migrations = {}, validate: accepts = () => true }) {
    validate(key);
    if (!Number.isSafeInteger(version) || version < 1) throw new TypeError("Expected a positive settings version.");
    const initial = encode(defaults);
    const checked = (value) => {
      const copy = JSON.parse(encode(value));
      if (accepts(copy) !== true) throw new CapillaryError("settings", "Invalid settings value.");
      return copy;
    };
    const transaction = (change) => {
      const previous = pending.get(key) ?? Promise.resolve();
      const result = previous.then(async () => {
        const record = await api.store.get(key);
        let value = JSON.parse(initial);
        let dirty = false;
        if (record !== null) {
          if (!Number.isSafeInteger(record.version) || record.version < 1 || record.version > version ||
              !Object.hasOwn(record, "value")) throw new CapillaryError("settings", "Unsupported settings version.");
          value = record.value;
          for (let next = record.version + 1; next <= version; next++) {
            if (typeof migrations[next] !== "function") throw new CapillaryError("settings", "Missing migration to " + next);
            value = await migrations[next](value);
            dirty = true;
          }
        }
        value = checked(value);
        if (change) value = checked(await change(value));
        if (change || dirty) await api.store.set(key, { version, value });
        return value;
      });
      const cleanup = () => { if (pending.get(key) === settled) pending.delete(key); };
      const settled = result.then(cleanup, cleanup);
      pending.set(key, settled);
      return result;
    };
    return Object.freeze({
      get: () => transaction(),
      set: (value) => transaction(() => value),
      update: (change) => transaction(change),
      reset: () => transaction(() => JSON.parse(initial)),
    });
  }

  async function watch(path, handler, { interval = 1000, onError = console.error } = {}) {
    if (!Number.isInteger(interval) || interval < 100 || interval > 2147483647 ||
        typeof handler !== "function" || typeof onError !== "function") throw new TypeError("Invalid watch options.");
    let last = await api.fs.stat(path);
    let stopped = false;
    const poll = async () => {
      try {
        const current = await api.fs.stat(path);
        if (!stopped && current !== last) {
          last = current;
          await handler(current);
        }
        if (!stopped) timer = setTimeout(poll, interval);
      } catch (error) {
        if (!stopped) onError(error);
      }
    };
    let timer = setTimeout(poll, interval);
    return () => { stopped = true; clearTimeout(timer); };
  }

  const api = Object.freeze({
    app: Object.freeze(metadata.app),
    ...(metadata.hot && { hot: metadata.hot }),
    ...(metadata.debug && { debug: metadata.debug }),
    /* CAP_PRESENCE */
    /* CAP_COMPUTE */
    /* CAP_TASKS */
    ...(metadata.buffer && {buffer: metadata.buffer(CapillaryError)}),
    ...(metadata.search && {search: metadata.search}),
    ...(metadata.canvas && {canvas: metadata.canvas}),
    ...(metadata.dataset && {dataset: metadata.dataset}),
    invoke, batch, reader, state, signal, on, once, settings, CapillaryError,
    window: Object.freeze({
      id: metadata.window,
      setTitle: (title) => invoke("cap.window.title", title),
      minimize: () => invoke("cap.window.minimize"),
      zoom: () => invoke("cap.window.zoom"),
      close: () => invoke("cap.window.close"),
    }),
    updates: Object.freeze({
      channel: metadata.app.channel ?? null,
      notes: metadata.app.releaseNotes ?? null,
      provider: metadata.app.updater ?? null,
      check: () => invoke("cap.updates.check"),
    }),
    notifications: Object.freeze({
      show: (title, message = "") => invoke("cap.notifications.show", { title, message, accept: "OK" }),
    }),
    sqlite: Object.freeze({
      query: (sql, params = []) => invoke("cap.sqlite.query", { sql, params }),
    }),
    secure: Object.freeze({
      get: (key) => invoke("cap.secure.get", { key }),
      set: (key, value) => invoke("cap.secure.set", { key, value }),
      remove: (key) => invoke("cap.secure.remove", { key }),
    }),
    http: Object.freeze({
      request: (url, { method = "GET", body, contentType } = {}) => invoke("cap.http.request", { url, method, body, contentType }),
    }),
    process: Object.freeze({
      run: (name, input = null) => invoke("cap.process.run", { name, input }),
    }),
    fs: Object.freeze({
      watch,
      read: (path) => invoke("cap.fs.read", { path }),
      write: (path, text) => invoke("cap.fs.write", { path, text }),
      remove: (path) => invoke("cap.fs.remove", { path }),
      stat: (path) => invoke("cap.fs.stat", { path }),
      list: (path = "") => invoke("cap.fs.list", { path }),
    }),
    clipboard: Object.freeze({
      readText: () => invoke("cap.clipboard.read"),
      writeText: (text) => invoke("cap.clipboard.write", text),
    }),
    dialog: Object.freeze({
      message: (title, message = "") => invoke("cap.dialog.message", { title, message, accept: "OK" }),
      confirm: (title, message = "", accept = "OK") => invoke("cap.dialog.confirm", { title, message, accept }),
      openText: () => invoke("cap.dialog.openText"),
      importFile: () => invoke("cap.dialog.importFile"),
      saveText: (name, text) => invoke("cap.dialog.saveText", { name, text }),
    }),
    store: Object.freeze({
      get: async (key) => {
        const value = await invoke("cap.store.get", key);
        if (value === null) return null;
        try { return JSON.parse(value); }
        catch { throw new CapillaryError("storage", "Stored data is not valid JSON."); }
      },
      set: async (key, value) => invoke("cap.store.set", { key, value: encode(value) }),
      remove: (key) => invoke("cap.store.remove", key),
    }),
  });
  Object.defineProperties(globalThis, {
    capillary: { value: api, enumerable: true },
    __capillaryDeliver: { value: deliver },
  });
})
