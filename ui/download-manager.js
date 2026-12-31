globalThis.CapillaryDownloadManager = function CapillaryDownloadManager(host, options) {
  "use strict";
  const { label = "Downloads", items = [], onCancel, onRetry, onProgress } = options;
  const events = new AbortController();
  const { signal } = events;
  const rows = new Map();
  const names = { queued: "Queued", running: "Downloading", done: "Complete", failed: "Failed", cancelled: "Cancelled" };

  function element(tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  const root = element("div");
  root.className = "cui-download-manager";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const list = element("ul");
  list.setAttribute("role", "list");
  list.tabIndex = -1;
  const empty = element("div", "No downloads");
  empty.className = "cui-empty";
  const status = element("span");
  status.className = "cui-sr-only";
  status.setAttribute("role", "status");
  root.append(element("strong", label), list, empty, status);

  function bytes(n) {
    let unit = 0;
    while (n >= 1024 && unit < 4) { n /= 1024; ++unit; }
    return Number(n.toFixed(1)) + " " + ["B", "KiB", "MiB", "GiB", "TiB"][unit];
  }
  function create(id) {
    const row = element("li"), body = element("div");
    const title = element("strong"), summary = element("div"), detail = element("div");
    const progress = element("progress"), button = element("button");
    row.dataset.id = id;
    row.tabIndex = -1;
    button.type = "button";
    button.className = "cui-button";
    body.append(title, summary, progress, detail);
    row.append(body, button);
    list.append(row);
    const entry = { row, title, summary, detail, progress, button };
    rows.set(id, entry);
    empty.hidden = true;
    return entry;
  }
  function upsert(item) {
    if (signal.aborted) return;
    const { id, name, state, received = 0, total, detail = "" } = item;
    if (!id || !name) throw new Error("Each download needs an ID and name.");
    if (!Object.hasOwn(names, state)) throw new RangeError("Unknown download state.");
    if (!Number.isSafeInteger(received) || received < 0 ||
        (total !== undefined && (!Number.isSafeInteger(total) || total < received))) {
      throw new RangeError("Invalid download byte counts.");
    }
    const entry = rows.get(id) ?? create(id);
    const { row, title, summary, progress, button, item: previous } = entry;
    entry.item = { ...item, received };
    let text = names[state];
    if (total > 0) {
      const percent = Math.floor(100 * received / total);
      text += " · " + percent + "% · " + bytes(received) + " of " + bytes(total);
      progress.max = total;
      progress.value = received;
    } else {
      if (received) text += " · " + bytes(received);
      progress.removeAttribute("value");
    }
    summary.textContent = text;
    if (entry.detail.textContent !== detail) entry.detail.textContent = detail;
    if (previous?.state !== state || previous.name !== name) {
      if (previous) status.textContent = name + " — " + names[state];
      title.textContent = name;
      row.dataset.state = state;
      progress.setAttribute("aria-label", name);
      progress.hidden = state !== "running";
      const retry = state === "failed" || state === "cancelled";
      const action = retry ? onRetry : state === "done" ? undefined : onCancel;
      if (!action && document.activeElement === button) row.focus();
      button.hidden = !action;
      button.textContent = retry ? "Retry" : "Cancel";
      button.setAttribute("aria-label", button.textContent + " " + name);
      entry.action = action;
    }
    if (previous && (previous.received !== received || previous.total !== total)) onProgress?.(id, received, total);
  }
  function remove(id) {
    const entry = rows.get(id);
    if (!entry) return false;
    const { row } = entry;
    const focused = row.contains(document.activeElement);
    const next = row.nextElementSibling ?? row.previousElementSibling;
    rows.delete(id);
    row.remove();
    empty.hidden = !!rows.size;
    if (focused) (next?.querySelector("button:not([hidden])") ?? next ?? list).focus();
    return true;
  }
  function update(id, patch) {
    const entry = rows.get(id);
    if (!entry) return false;
    upsert({ ...entry.item, ...patch, id });
    return true;
  }
  list.addEventListener("click", e => {
    const button = e.target.closest("button");
    if (!button || button.hidden) return;
    const id = button.closest("li").dataset.id;
    rows.get(id)?.action?.(id, api);
  }, { signal });
  const api = {
    get items() { return Array.from(rows.values(), entry => ({ ...entry.item })); },
    upsert, update, remove,
    destroy() { events.abort(); rows.clear(); root.remove(); list.replaceChildren(); }
  };
  for (const item of items) {
    if (rows.has(item.id)) throw new Error("Each download needs a unique ID.");
    upsert(item);
  }
  host.replaceChildren(root);
  return api;
};
