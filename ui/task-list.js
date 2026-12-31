globalThis.CapillaryTaskList = function CapillaryTaskList(host, options) {
  "use strict";
  const { label, items = [], onCancel, onRetry } = options;
  const states = ["queued", "running", "done", "failed", "cancelled"];
  const rows = new Map();
  const list = document.createElement("ul");
  list.className = "cui-task-list";
  list.setAttribute("role", "list");
  list.setAttribute("aria-label", label);
  list.tabIndex = -1;
  const status = document.createElement("div");
  status.className = "cui-sr-only";
  status.setAttribute("role", "status");
  let destroyed = false, announced;

  function createRow(id) {
    const row = document.createElement("li");
    row.tabIndex = -1;
    const body = document.createElement("div");
    const title = document.createElement("strong");
    const state = document.createElement("span");
    const detail = document.createElement("div");
    const progress = document.createElement("progress");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cui-button";
    body.append(title, state, detail);
    row.append(body);
    list.append(row);
    const entry = { row, body, title, state, detail, progress, button };
    rows.set(id, entry);
    return entry;
  }

  function upsert(item) {
    if (destroyed) return;
    const { id, label, state, progress, detail } = item;
    if (id == null || id === "") throw new Error("Each task needs an ID.");
    if (!states.includes(state)) throw new RangeError("Unknown task state.");
    if (progress !== undefined && (!Number.isFinite(progress) || progress < 0 || progress > 1)) {
      throw new RangeError("Expected task progress between 0 and 1.");
    }
    const entry = rows.get(id) ?? createRow(id);
    const { row, body, button, item: previous } = entry;
    const name = state[0].toUpperCase() + state.slice(1);
    entry.item = { ...item };
    if (previous && previous.state !== state) {
      announced = id;
      status.textContent = label + " — " + name;
    }
    if (previous?.detail !== detail) entry.detail.textContent = detail ?? "";
    entry.state.textContent = progress === undefined ? name : name + " · " + Math.round(progress * 100) + "%";
    if (progress !== undefined || state === "running") {
      if (progress === undefined) entry.progress.removeAttribute("value");
      else entry.progress.value = progress;
      if (!entry.progress.parentNode) body.append(entry.progress);
    } else entry.progress.remove();

    // Progress updates leave the label and focused control untouched.
    if (previous?.state === state && previous.label === label) return;
    row.dataset.state = state;
    entry.title.textContent = label;
    entry.progress.setAttribute("aria-label", label);
    const retry = state === "failed" || state === "cancelled";
    const action = retry ? onRetry : state === "done" ? null : onCancel;
    if (action) {
      button.textContent = retry ? "Retry" : "Cancel";
      button.setAttribute("aria-label", button.textContent + " " + label);
      button.onclick = () => action(id);
      if (!button.parentNode) row.append(button);
    } else {
      if (document.activeElement === button) row.focus();
      button.onclick = null;
      button.remove();
    }
  }

  function remove(id) {
    const entry = rows.get(id);
    if (!entry) return;
    const { row, button } = entry;
    const focused = row.contains(document.activeElement);
    const neighbor = row.nextElementSibling ?? row.previousElementSibling;
    rows.delete(id);
    if (announced === id) status.textContent = "";
    button.onclick = null;
    row.remove();
    if (focused) (neighbor?.querySelector("button") ?? neighbor ?? list).focus();
  }

  items.forEach(upsert);
  host.replaceChildren(list, status);
  return {
    get items() { return Array.from(rows.values(), entry => ({ ...entry.item })); },
    upsert, remove,
    destroy() {
      destroyed = true;
      for (const { button } of rows.values()) button.onclick = null;
      rows.clear();
      list.replaceChildren();
      list.remove();
      status.remove();
    },
  };
};
