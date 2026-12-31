// Only the dev installer loads this file. Install the bridge on an isolated
// target first so the public descriptors can stay immutable in every mode.
((metadata, windows, install) => {
  "use strict";
  const target = {};
  const host = metadata.transport ?? globalThis.webkit.messageHandlers.capillary;
  const prefix = metadata.token ? metadata.token.length + 1 : 0;
  const grants = windows.find(view => view.id === metadata.window);
  const commands = new Set(grants?.commands?.filter(name => !name.startsWith("cap.")));
  const tracks = new Map();
  const encoder = new TextEncoder();
  const identifier = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;
  let panel;
  let generation = 0;

  function track(name, hooks) {
    if (typeof name !== "string" || !identifier.test(name) ||
        typeof hooks?.snapshot !== "function" || typeof hooks.restore !== "function") {
      throw new TypeError("Expected a state name, snapshot and restore.");
    }
    if (tracks.has(name)) throw new Error("State name already registered.");
    if (tracks.size >= 16) throw new RangeError("At most 16 state tracks can be registered.");
    const entry = { hooks, busy: false };
    tracks.set(name, entry);
    panel?.addTrack(name, entry);
    return () => {
      if (tracks.get(name) !== entry) return;
      tracks.delete(name);
      entry.view?.remove();
      entry.view = undefined;
    };
  }

  // Save complete JSON values, never a truncated preview or a live app reference.
  function serialize(value) {
    if (typeof value?.then === "function") {
      Promise.resolve(value).catch(() => {});
      throw new TypeError();
    }
    // Stop early on large arrays and repeated references, before allocating
    // their entire JSON expansion. Check the exact encoded size afterwards.
    let remaining = 16384;
    const json = JSON.stringify(value, function (key, item) {
      remaining -= 1 + (Array.isArray(this) ? 0 : key.length) + (typeof item === "string" ? item.length : 0);
      if (remaining < 0) throw new RangeError();
      if (item === null || typeof item === "string" || typeof item === "boolean" ||
          Number.isFinite(item) || Array.isArray(item) ||
          Object.prototype.toString.call(item) === "[object Object]") return item;
      throw new TypeError();
    });
    if (json.length > 16384 || encoder.encode(json).length > 16384) throw new RangeError();
    return json;
  }

  function capture(name) {
    const entry = tracks.get(name);
    const view = entry?.view;
    if (!view || entry.busy) return false;
    entry.busy = true;
    try {
      const json = serialize(entry.hooks.snapshot());
      if (entry.view !== view) return false;
      view.frames.splice(view.index + 1);
      view.frames.push(json);
      if (view.frames.length > 50) view.frames.shift();
      view.index = view.frames.length - 1;
      view.error = "";
      return true;
    } catch {
      view.error = "Capture failed. Use JSON up to 16 KiB.";
      return false;
    } finally {
      entry.busy = false;
      entry.view?.refresh();
    }
  }

  async function travel(entry, view, step) {
    const next = view.index + step;
    if (entry.view !== view || entry.busy || !view.frames[next]) return;
    entry.busy = true;
    view.error = "";
    view.refresh();
    try {
      await entry.hooks.restore(JSON.parse(view.frames[next]));
      view.index = next;
    } catch {
      view.error = "Restore failed.";
    } finally {
      entry.busy = false;
      entry.view?.refresh();
    }
  }

  function record(kind, name, result, start, session) {
    if (!panel || generation !== session) return;
    const elapsed = (performance.now() - start).toFixed(1);
    const row = document.createElement("tr");
    for (const value of [kind, name, result, elapsed]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      cell.style.padding = "4px 6px";
      cell.style.borderBottom = "1px solid #293749";
      row.append(cell);
    }
    if (result === "forbidden") row.style.color = "#ffae96";
    panel.body.prepend(row);
    if (panel.body.childElementCount > 100) panel.body.lastElementChild.remove();
  }

  async function trace(line) {
    const name = line.slice(prefix, line.indexOf("\n", prefix));
    const session = generation;
    const start = performance.now();
    let result = "transport";
    try {
      const reply = await host.postMessage(line);
      try {
        const parsed = JSON.parse(reply);
        const code = parsed?.error?.code;
        result = typeof code === "string" && identifier.test(code) ? code : "protocol";
        if (parsed?.ok === true) result = "ok";
        if (parsed?.ok === true && session === generation && panel.capture.checked &&
            commands.has(name)) {
          panel.snapshot.textContent = name + "\n" + JSON.stringify(parsed.value, null, 2).slice(0, 4096);
        }
      } catch { /* The bridge reports a malformed transport reply. */ }
      return reply;
    } finally {
      record("IPC", name, result, start, session);
    }
  }
  const transport = { postMessage: line => panel ? trace(line) : host.postMessage(line) };
  install(target, { ...metadata, transport, debug: Object.freeze({ track, capture }) });
  const properties = Object.getOwnPropertyDescriptors(target);
  properties.__capillaryDeliver.value = (name, json) => {
    if (!panel) return target.__capillaryDeliver(name, json);
    const session = generation;
    const start = performance.now();
    try { return target.__capillaryDeliver(name, json); }
    finally { record("Event", name, "received", start, session); }
  };
  Object.defineProperties(globalThis, properties);

  function close() {
    panel.clear(true);
    panel.host.remove();
    panel = undefined;
  }

  function element(parent, tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  }

  function preview(parent) {
    const node = element(parent, "pre");
    Object.assign(node.style, { whiteSpace: "pre-wrap", maxHeight: "120px", overflow: "auto", margin: "0" });
    return node;
  }

  function toolbar(parent) {
    const row = element(parent, "div");
    Object.assign(row.style, { display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", margin: "4px 0" });
    return row;
  }

  function checkbox(parent, text) {
    const label = element(parent, "label");
    const input = element(label, "input");
    input.type = "checkbox";
    element(label, "span", text);
    return input;
  }

  function commandRunner(parent) {
    const details = element(parent, "details");
    element(details, "summary", "Run an app command").style.cursor = "pointer";
    element(details, "div", "Runs against the live app. Changes can be permanent.");
    const row = toolbar(details);
    const select = element(row, "select");
    select.setAttribute("aria-label", "App command");
    select.style.maxWidth = "100%";
    for (const name of commands) element(select, "option", name).value = name;
    const payload = element(row, "textarea");
    payload.setAttribute("aria-label", "JSON payload");
    payload.placeholder = "JSON (default null)";
    payload.autocomplete = "off";
    payload.spellcheck = false;
    payload.rows = 1;
    payload.style.flex = "1";
    const run = element(row, "button", "Run");
    const status = element(details, "div");
    status.setAttribute("role", "status");
    let request;
    run.onclick = async () => {
      const name = select.value;
      if (!commands.has(name) || run.disabled) return;
      let value;
      try { value = JSON.parse(payload.value.trim() || "null"); }
      catch { status.textContent = "Enter valid JSON."; return; }
      run.disabled = true;
      payload.value = "";
      status.textContent = "Running…";
      const current = target.capillary.invoke(name, value);
      request = current;
      try {
        await current;
        if (request === current) status.textContent = name + " succeeded.";
      } catch {
        if (request === current) status.textContent = name + " failed.";
      } finally {
        run.disabled = false;
        request = undefined;
      }
    };
    return () => {
      request = undefined;
      status.textContent = payload.value = "";
    };
  }

  function addHistory(parent, name, entry) {
    const section = element(parent, "details");
    element(section, "summary", "Time travel · " + name).style.cursor = "pointer";
    const row = toolbar(section);
    const save = element(row, "button", "Capture");
    const back = element(row, "button", "Rewind");
    const position = element(row, "span");
    const forward = element(row, "button", "Redo");
    const show = checkbox(row, "Show state");
    const status = element(section, "div");
    status.setAttribute("role", "status");
    const snapshot = preview(section);
    const view = {
      frames: [], index: -1, error: "",
      remove() {
        view.frames.length = 0;
        snapshot.textContent = "";
        section.remove();
      },
      refresh() {
        const { frames, index } = view;
        save.disabled = entry.busy;
        back.disabled = entry.busy || index < 1;
        forward.disabled = entry.busy || index + 1 >= frames.length;
        position.textContent = (index + 1) + " / " + frames.length;
        status.textContent = entry.busy ? "Restoring…" : view.error;
        snapshot.textContent = show.checked ? (frames[index] ?? "").slice(0, 4096) : "";
      },
    };
    entry.view = view;
    save.onclick = () => capture(name);
    back.onclick = () => travel(entry, view, -1);
    forward.onclick = () => travel(entry, view, 1);
    show.onchange = view.refresh;
    view.refresh();
  }

  function open() {
    const host = document.createElement("aside");
    host.setAttribute("aria-label", "Capillary inspector");
    const shadow = host.attachShadow({ mode: "closed" });
    Object.assign(host.style, {
      all: "initial", position: "fixed", bottom: "8px", right: "8px", zIndex: "2147483647",
      width: "min(520px, calc(100vw - 16px))", maxHeight: "48vh", overflow: "auto",
      boxSizing: "border-box", borderRadius: "10px", border: "1px solid #47586c",
      boxShadow: "0 8px 32px #0005", backgroundColor: "#131d2a", color: "#eef4ff",
      font: "13px/1.5 system-ui, sans-serif", padding: "12px", overflowWrap: "anywhere",
    });
    const bar = toolbar(shadow);
    element(bar, "strong", "Capillary · " + metadata.window).style.flex = "1";
    const clear = element(bar, "button", "Clear");
    element(bar, "button", "Close").onclick = close;
    const details = element(shadow, "details");
    element(details, "summary", "Window permissions and commands").style.cursor = "pointer";
    for (const key of ["permissions", "commands"]) {
      element(details, "div", key + " · " + (grants?.[key]?.join(", ") || "none"));
    }
    const resetCommand = commands.size ? commandRunner(shadow) : undefined;
    const replies = checkbox(shadow, "Show state from the latest app command reply");
    const snapshot = preview(shadow);
    replies.onchange = () => { generation++; snapshot.textContent = ""; };
    const histories = element(shadow, "div");
    const addTrack = (name, entry) => addHistory(histories, name, entry);
    for (const [name, entry] of tracks) addTrack(name, entry);
    const table = element(shadow, "table");
    Object.assign(table.style, { width: "100%", textAlign: "left", font: "12px/1.5 monospace" });
    const head = element(element(table, "thead"), "tr");
    for (const label of ["Kind", "Name", "Result", "ms"]) element(head, "th", label);
    const body = element(table, "tbody");
    function reset(closing = false) {
      generation++;
      body.replaceChildren();
      snapshot.textContent = "";
      resetCommand?.();
      for (const [name, entry] of tracks) {
        entry.view.remove();
        entry.view = undefined;
        if (!closing) addTrack(name, entry);
      }
    }
    clear.onclick = () => reset();
    panel = { host, body, capture: replies, snapshot, addTrack, clear: reset };
    document.documentElement.append(host);
  }

  globalThis.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey ||
        (event.key.toLowerCase() !== "i" && event.code !== "Period") || event.repeat) return;
    event.preventDefault();
    event.stopPropagation();
    if (panel) close();
    else open();
  }, true);
})
