// Installed only in development and smoke builds. No extra JS globals.
((metadata) => {
  "use strict";
  const host = metadata.transport ?? globalThis.webkit.messageHandlers.capillary;
  const prefix = metadata.token ? metadata.token + "\n" : "";
  function format(value) {
    try {
      if (value instanceof Error) return value + (value.stack ? " " + value.stack : "");
      if (typeof value === "object") return JSON.stringify(value) ?? String(value);
      return String(value);
    } catch { return "[unprintable]"; }
  }
  function send(level, values) {
    try {
      let text = "";
      for (const value of values) {
        text += (text ? " " : "") + format(value).slice(0, 4000 - text.length);
        if (text.length >= 4000) break;
      }
      const line = text.slice(0, 4000).replace(/[\x00-\x1f\x7f\u2028\u2029]/g, " ");
      const name = level === "uncaught" ? "!uncaught" : "!console";
      host.postMessage(prefix + name + "\n" + level + " " + line).catch(() => {});
      if (level === "uncaught") metadata.reportUncaught?.(text);
    } catch { /* Logging must never break the application. */ }
  }
  for (const method of ["log", "info", "warn", "error", "debug"]) {
    if (typeof console[method] !== "function") continue;
    const original = console[method].bind(console);
    console[method] = (...values) => { original(...values); send(method, values); };
  }
  globalThis.addEventListener("error", event => {
    if (event.target === globalThis) {
      send("uncaught", [event.message, event.filename + ":" + event.lineno + ":" + event.colno]);
    } else if (event.target?.tagName === "SCRIPT" && event.target.src) {
      send("uncaught", ["Could not load script", event.target.src]);
    } else if (event.target?.tagName === "LINK" && event.target.rel === "stylesheet") {
      send("uncaught", ["Could not load stylesheet", event.target.href]);
    }
  }, true);
  globalThis.addEventListener("unhandledrejection", event => {
    send("uncaught", ["Unhandled promise rejection", event.reason]);
  });
})
