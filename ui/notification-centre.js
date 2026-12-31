globalThis.CapillaryNotificationCentre = function CapillaryNotificationCentre(host, options) {
  "use strict";
  const { label = "Notifications", items = [], onChange } = options;
  const events = new AbortController();
  const { signal } = events;
  const entries = new Map();
  let history = false;

  function element(tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function button(text, name = text) {
    const node = element("button", text);
    node.type = "button";
    node.className = "cui-button";
    node.setAttribute("aria-label", name);
    return node;
  }
  const root = element("div");
  root.className = "cui-notification-centre";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const header = element("div");
  header.className = "cui-centre-header";
  const count = element("span");
  count.setAttribute("role", "status");
  const inbox = button("Inbox"), archive = button("History"), all = button("Mark all read");
  const controls = element("div");
  controls.className = "cui-centre-actions";
  controls.append(inbox, archive, all);
  header.append(element("strong", label), count);
  const list = element("ul"), empty = element("div");
  list.setAttribute("role", "list");
  list.className = "cui-centre-list";
  empty.className = "cui-empty";
  root.append(header, controls, list, empty);

  function snapshot() {
    return Array.from(entries.values(), item => ({ ...item }));
  }
  function draw() {
    const focus = document.activeElement;
    const previous = focus?.closest("li");
    const index = previous ? [...list.children].indexOf(previous) : -1;
    const rows = document.createDocumentFragment();
    let unread = 0;
    for (const item of entries.values()) {
      if (!item.archived && !item.read) ++unread;
      if (item.archived !== history) continue;
      const row = element("li");
      row.dataset.id = item.id;
      const text = element("div");
      const title = element("strong", item.title);
      if (!item.read) {
        row.dataset.unread = "true";
        const hint = element("span", "Unread ");
        hint.className = "cui-sr-only";
        title.prepend(hint);
      }
      text.append(title);
      if (item.time) text.append(element("span", item.time));
      if (item.message) text.append(element("p", item.message));
      const actions = element("div");
      if (!history) {
        const name = item.read ? "Mark unread" : "Mark read";
        const toggle = button(name, name + " " + item.title);
        toggle.dataset.action = "read";
        actions.append(toggle);
      }
      const action = history ? "Restore" : "Archive";
      actions.append(button(action, action + " " + item.title));
      row.append(text, actions);
      rows.append(row);
    }
    const summary = unread + " unread";
    if (count.textContent !== summary) count.textContent = summary;
    inbox.setAttribute("aria-pressed", String(!history));
    archive.setAttribute("aria-pressed", String(history));
    all.hidden = history;
    all.disabled = !unread;
    list.replaceChildren(rows);
    empty.textContent = history ? "No archived notifications" : "Inbox empty";
    empty.hidden = !!list.children.length;
    if (index >= 0) {
      const same = [...list.children].find(row => row.dataset.id === previous.dataset.id);
      const target = same ?? list.children[index] ?? list.lastElementChild;
      const actions = target?.lastElementChild;
      (focus.dataset.action ? actions?.firstElementChild : actions?.lastElementChild)?.focus();
      if (!target) (history ? archive : inbox).focus();
    } else if (focus === all && all.disabled) inbox.focus();
  }
  function showHistory(show = true) {
    if (signal.aborted) return;
    history = show;
    draw();
  }
  function update(id, patch) {
    const item = entries.get(id);
    if (!item || signal.aborted) return false;
    Object.assign(item, patch);
    draw();
    onChange?.(snapshot());
    return true;
  }
  function add(item) {
    if (!item.id || entries.has(item.id)) throw new Error("Each notification needs a unique ID.");
    entries.set(item.id, { ...item, read: !!item.read, archived: !!item.archived });
  }
  inbox.addEventListener("click", () => showHistory(false), { signal });
  archive.addEventListener("click", () => showHistory(), { signal });
  all.addEventListener("click", () => {
    for (const item of entries.values()) if (!item.archived) item.read = true;
    draw();
    onChange?.(snapshot());
  }, { signal });
  list.addEventListener("click", e => {
    const button = e.target.closest("button");
    if (!button) return;
    const id = button.closest("li").dataset.id;
    update(id, button.dataset.action ? { read: !entries.get(id).read } : { archived: !history, read: true });
  }, { signal });
  items.forEach(add);
  draw();
  host.replaceChildren(root);
  return {
    get items() { return snapshot(); },
    get history() { return history; },
    showHistory,
    push(item) {
      if (signal.aborted) return;
      add(item);
      draw();
      onChange?.(snapshot());
    },
    markRead(id, read = true) { return update(id, { read }); },
    archive(id) { return update(id, { archived: true, read: true }); },
    restore(id) { return update(id, { archived: false }); },
    remove(id) {
      if (!entries.delete(id)) return false;
      draw();
      onChange?.(snapshot());
      return true;
    },
    destroy() { events.abort(); entries.clear(); root.remove(); list.replaceChildren(); }
  };
};
