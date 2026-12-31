globalThis.CapillaryLogViewer = function CapillaryLogViewer(host, options) {
  "use strict";
  const { label, entries = [], maxEntries = 10000, tail = true } = options;
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 250000)
    throw new RangeError("Expected maxEntries from 1 to 250000.");
  const doc = host.ownerDocument, win = doc.defaultView;
  const root = doc.createElement("div"), tools = doc.createElement("div");
  const search = doc.createElement("input"), follow = doc.createElement("label");
  const checkbox = doc.createElement("input"), count = doc.createElement("span");
  const view = doc.createElement("div"), body = doc.createElement("div"), blank = doc.createElement("div");
  root.className = "cui-log-viewer";
  tools.className = "cui-log-tools";
  search.className = "cui-input";
  search.type = "search";
  search.placeholder = "Filter messages";
  search.setAttribute("aria-label", "Filter " + label);
  checkbox.type = "checkbox";
  checkbox.checked = tail;
  follow.append(checkbox, "Tail");
  tools.append(search, count, follow);
  view.className = "cui-log-view";
  view.tabIndex = 0;
  view.setAttribute("role", "region");
  view.setAttribute("aria-label", label);
  body.setAttribute("role", "list");
  blank.className = "cui-empty";
  view.append(body, blank);
  root.append(tools, view);
  host.replaceChildren(root);

  // Two circular queues keep append and eviction constant time, including
  // when only a small fraction of incoming entries match the filter.
  function queue() {
    const slots = [];
    let start = 0;
    return {
      length: 0,
      at(i) { return slots[(start + i) % maxEntries]; },
      push(entry) { slots[(start + this.length++) % maxEntries] = entry; },
      shift() {
        slots[start] = undefined;
        start = (start + 1) % maxEntries;
        this.length--;
      },
      clear() { slots.length = start = this.length = 0; },
    };
  }
  const all = queue(), matches = queue();
  const rowHeight = 26;
  let query = "", frame, dropped = 0, destroyed = false;
  let first, last;
  function paint(force = false) {
    const from = Math.max(0, Math.floor(view.scrollTop / rowHeight) - 4);
    const to = Math.min(matches.length, Math.ceil((view.scrollTop + view.clientHeight) / rowHeight) + 4);
    if (!force && first === from && last === to) return;
    first = from;
    last = to;
    const fragment = doc.createDocumentFragment();
    for (let i = from; i < to; i++) {
      const entry = matches.at(i);
      const row = doc.createElement("div");
      row.setAttribute("role", "listitem");
      row.setAttribute("aria-posinset", i + 1);
      row.setAttribute("aria-setsize", matches.length);
      row.style.top = i * rowHeight + "px";
      const level = doc.createElement("span");
      level.dataset.level = entry.level;
      level.textContent = entry.level.toUpperCase();
      row.append(level, entry.message.replace(/\r\n?|\n/g, " ↵ "));
      fragment.append(row);
    }
    body.replaceChildren(fragment);
  }
  function flush() {
    if (destroyed) return;
    if (frame != null) win.cancelAnimationFrame(frame);
    frame = undefined;
    const top = view.scrollTop - dropped * rowHeight;
    dropped = 0;
    count.textContent = query ? matches.length + " / " + all.length : String(all.length);
    blank.hidden = !!matches.length;
    blank.textContent = query ? "No matching messages" : "No messages";
    body.hidden = !matches.length;
    body.style.height = matches.length * rowHeight + "px";
    view.scrollTop = checkbox.checked ? view.scrollHeight : Math.max(0, top);
    paint(true);
  }
  function append(input) {
    if (destroyed) return;
    const batch = Array.isArray(input) ? input : [input];
    for (let i = Math.max(0, batch.length - maxEntries); i < batch.length; i++) {
      const item = batch[i];
      const entry = typeof item === "string" ? { level: "info", message: item } :
        { level: item.level || "info", message: item.message };
      entry.search = (entry.level + " " + entry.message).toLowerCase();
      if (all.length === maxEntries) {
        if (matches.length && matches.at(0) === all.at(0)) {
          matches.shift();
          dropped++;
        }
        all.shift();
      }
      all.push(entry);
      if (entry.search.includes(query)) matches.push(entry);
    }
    frame ??= win.requestAnimationFrame(flush);
  }
  function filter(text) {
    if (destroyed) return;
    search.value = text;
    query = text.trim().toLowerCase();
    matches.clear();
    for (let i = 0; i < all.length; i++) {
      const entry = all.at(i);
      if (entry.search.includes(query)) matches.push(entry);
    }
    view.scrollTop = 0;
    flush();
  }
  function setTail(enabled) {
    if (destroyed) return;
    checkbox.checked = enabled;
    flush();
  }
  checkbox.onchange = flush;
  search.oninput = () => filter(search.value);
  search.onkeydown = event => {
    if (event.key === "Enter") event.preventDefault();
    if (event.key === "Escape") {
      event.preventDefault();
      filter("");
      view.focus();
    }
  };
  view.onscroll = () => {
    if (view.scrollTop + view.clientHeight < view.scrollHeight - 1) checkbox.checked = false;
    paint();
  };
  view.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const page = Math.max(rowHeight, view.clientHeight - rowHeight);
    const top = view.scrollTop;
    const moves = { Home: 0, ArrowDown: top + rowHeight, ArrowUp: top - rowHeight,
      PageDown: top + page, PageUp: top - page };
    if (event.key === "End") setTail(true);
    else if (Object.hasOwn(moves, event.key)) {
      checkbox.checked = false;
      view.scrollTop = moves[event.key];
    } else return;
    event.preventDefault();
  };
  append(entries);
  flush();
  const observer = new ResizeObserver(flush);
  observer.observe(view);
  return {
    get count() { return all.length; },
    get matchCount() { return matches.length; },
    get tail() { return checkbox.checked; },
    append, filter, setTail,
    clear() {
      all.clear();
      matches.clear();
      flush();
    },
    destroy() {
      destroyed = true;
      observer.disconnect();
      if (frame != null) win.cancelAnimationFrame(frame);
      search.oninput = search.onkeydown = checkbox.onchange = view.onscroll = view.onkeydown = null;
      all.clear();
      matches.clear();
      body.replaceChildren();
      root.remove();
    },
  };
};
