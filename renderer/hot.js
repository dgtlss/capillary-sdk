// Installed at document start in dev only. Updates arrive over the host's
// private control channel. No source code is evaluated from these messages.
((metadata) => {
  "use strict";
  const modules = new Map();
  let overlay;
  let lastId;
  let missed = false;
  let pending = Promise.resolve();

  function clear() {
    overlay?.remove();
    overlay = undefined;
  }

  function show(title, message) {
    clear();
    const host = document.createElement("aside");
    host.setAttribute("role", "alert");
    host.setAttribute("aria-label", "Capillary development error");
    const shadow = host.attachShadow({ mode: "closed" });
    Object.assign(host.style, {
      all: "initial", position: "fixed", zIndex: "2147483647", top: "12px", left: "12px",
      width: "min(680px, calc(100vw - 24px))", maxHeight: "55vh", overflow: "auto",
      boxSizing: "border-box", padding: "16px", borderRadius: "10px", background: "#151e2c",
      color: "#f5f7fc", boxShadow: "0 8px 32px #0005", borderTop: "4px solid #ff947c",
      font: "14px/1.5 system-ui, sans-serif",
    });
    const heading = document.createElement("strong");
    heading.textContent = title + " · " + metadata.window;
    const detail = document.createElement("pre");
    detail.textContent = message.slice(0, 8192);
    Object.assign(detail.style, { whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginBottom: "0" });
    const dismiss = document.createElement("button");
    dismiss.textContent = "Dismiss";
    dismiss.style.float = "right";
    dismiss.onclick = clear;
    shadow.append(dismiss, heading, detail);
    overlay = host;
    document.documentElement.append(host);
  }
  metadata.reportUncaught = text => show("Renderer error", text);

  // Custom WebKit schemes can have a null origin. Compare the scheme and
  // authority explicitly and match decoded paths against the CLI's file list.
  function localPath(url) {
    if (url.protocol !== location.protocol || url.host !== location.host || url.username || url.password) return;
    try { return decodeURIComponent(url.pathname.slice(1)); } catch { return; }
  }

  function accept(path, handler) {
    const url = new URL(path, location.href);
    const key = localPath(url);
    if (!key || !/\.m?js$/i.test(key) || typeof handler !== "function")
      throw new TypeError("Expected a local JavaScript module path and an update handler.");
    const entry = { url, handler };
    if (!modules.has(key)) modules.set(key, new Set());
    const group = modules.get(key);
    group.add(entry);
    return () => {
      group.delete(entry);
      if (!group.size && modules.get(key) === group) modules.delete(key);
    };
  }
  metadata.hot = Object.freeze({ accept });

  function versioned(source, id) {
    const url = new URL(source);
    url.searchParams.set("__capillary", id);
    return url.href;
  }

  function replaceStyle(link, id) {
    return new Promise((resolve, reject) => {
      const next = link.cloneNode(false);
      next.href = versioned(link.href, id);
      next.onload = next.onerror = event => {
        next.onload = next.onerror = null;
        if (event.type === "load") { link.remove(); resolve(); }
        else { next.remove(); reject(new Error("Could not load " + link.href)); }
      };
      link.after(next);
    });
  }

  async function apply(raw) {
    let update;
    try { update = JSON.parse(raw); } catch { return location.reload(); }
    if (!Number.isSafeInteger(update?.id)) return location.reload();
    const { id, files, error } = update;
    if (id <= lastId) return;
    if (lastId !== undefined && id !== lastId + 1) missed = true;
    lastId = id;
    if (update.blood && !missed) return clear();
    if (error) return show("Rebuild failed", String(error));
    if (missed || !Array.isArray(files) || !files.length) return location.reload();

    // Plan the entire batch before running any callbacks or replacing links.
    const jobs = [];
    for (const path of files) {
      const group = modules.get(path);
      if (group) {
        for (const { url, handler } of group)
          jobs.push(async () => handler(await import(versioned(url, id))));
      } else if (/\.css$/i.test(path)) {
        const links = [...document.querySelectorAll('link[rel~="stylesheet"][href]')]
          .filter(link => !link.disabled && localPath(new URL(link.href)) === path);
        if (!links.length) return location.reload();
        for (const link of links) jobs.push(() => replaceStyle(link, id));
      } else return location.reload();
    }
    clear();
    for (const [index, run] of jobs.entries()) {
      try { await run(); }
      catch (cause) {
        if (index + 1 < jobs.length) missed = true;
        const message = files.join(", ") + "\n" + cause + (cause?.stack ? "\n" + cause.stack : "");
        console.error("Hot update failed", message);
        show("Hot update failed", message);
        return;
      }
    }
  }

  function reload(raw) {
    pending = pending.then(() => apply(raw)).catch(() => location.reload());
    return pending;
  }
  Object.defineProperty(globalThis, "__capillaryReload", { value: reload });
  globalThis.chrome?.webview?.addEventListener("message", ({ data }) => {
    if (typeof data?.hot === "string") reload(data.hot);
  });
})
