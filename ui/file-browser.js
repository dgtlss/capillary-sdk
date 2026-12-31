// fs.list returns child names only. Never read a file or infer its type from its name.
globalThis.CapillaryFileBrowser = function CapillaryFileBrowser(host, options) {
  "use strict";
  const { label = "Files", path: initial = "", list, onNavigate, onActivate, onError } = options ?? {};
  const root = document.createElement("div");
  root.className = "cui-file-browser";
  const toolbar = document.createElement("div");
  toolbar.className = "cui-file-browser-tools";
  const location = document.createElement("strong");
  location.dir = "auto";
  function button(text) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "cui-button";
    node.textContent = text;
    return node;
  }
  const up = button("Up");
  up.disabled = true;
  const reload = button("Refresh");
  toolbar.append(up, location, reload);
  const view = document.createElement("div");
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  const enter = button("Open as folder");
  enter.hidden = true;
  const error = document.createElement("div");
  error.className = "cui-error";
  error.setAttribute("role", "alert");
  root.append(toolbar, view, status, enter, error);
  host.replaceChildren(root);

  const events = new AbortController();
  const { signal } = events;
  let path = "", revision = 0, busy = false;
  const kinds = { file: "File", folder: "Folder", unknown: "Item" };
  const table = CapillaryUI.table(view, {
    label, empty: "No items", columns: [
      { label: "Name", render(entry) {
        const name = document.createElement("span");
        name.className = "cui-file-browser-name";
        name.dataset.kind = entry.kind;
        name.title = name.textContent = entry.name;
        return name;
      } },
      { label: "Kind", width: "min(6em, 38%)", render: entry => kinds[entry.kind] },
    ],
    onSelect: display,
    onActivate(entry) {
      if (busy) return;
      if (entry.kind === "folder") navigate(entry.path);
      else {
        status.textContent = "Selected " + entry.name;
        onActivate?.(entry);
      }
    },
  });

  function display() {
    location.title = location.textContent = path || label;
    up.disabled = !path;
    enter.hidden = table.selected?.kind !== "unknown";
    view.setAttribute("aria-busy", String(busy));
    const count = table.rows.length;
    status.textContent = busy ? "Loading…" : count + (count === 1 ? " item" : " items");
  }

  function valid(name) {
    return typeof name === "string" && name && name !== "." && name !== ".." && !/[\\/:\0]/.test(name);
  }

  async function navigate(next) {
    if (signal.aborted) return false;
    const current = ++revision;
    busy = true;
    error.textContent = "";
    display();
    let rows;
    try {
      if (next === ".") next = "";
      if (typeof next !== "string" || (next && !next.split("/").every(valid))) {
        throw new TypeError("Use a relative folder path without traversal.");
      }
      if (!list && !globalThis.capillary?.fs?.list) throw new Error("Provide a folder listing to browse files.");
      const entries = await (list ? list(next) : globalThis.capillary.fs.list(next));
      if (current !== revision) return false;
      rows = entries.map(item => {
        const name = typeof item === "string" ? item : item.name;
        const kind = typeof item === "string" ? "unknown" : item.kind;
        if (!valid(name) || !Object.hasOwn(kinds, kind)) throw new TypeError("Invalid folder entry.");
        return Object.freeze({ name, kind, path: next ? next + "/" + name : name });
      });
    } catch (reason) {
      if (current !== revision) return false;
      busy = false;
      display();
      error.textContent = reason?.message || "Could not list this folder.";
      onError?.(reason);
      return false;
    }
    const selected = next === path ? table.selected?.path : path;
    const moved = next !== path;
    path = next;
    busy = false;
    table.set(rows, rows.findIndex(entry => entry.path === selected));
    if ((document.activeElement === up && !path) || document.activeElement === enter) view.focus();
    display();
    if (moved) onNavigate?.(path);
    return true;
  }

  function refresh() { return navigate(path); }
  up.addEventListener("click", () => navigate(path.split("/").slice(0, -1).join("/")), { signal });
  reload.addEventListener("click", refresh, { signal });
  enter.addEventListener("click", () => {
    if (table.selected?.kind === "unknown") navigate(table.selected.path);
  }, { signal });
  navigate(initial);
  return {
    navigate, refresh,
    get path() { return path; },
    get busy() { return busy; },
    get selected() { return table.selected; },
    destroy() {
      ++revision;
      busy = false;
      events.abort();
      table.destroy();
      root.remove();
    },
  };
};
