// Keep CSS coordinates well inside the layout limits of WebKit and Chromium.
const RANGE = 4_000_000, EDGE = 65_536;
const PAGE = 128, CACHE = 16, CONCURRENCY = 4, OVERSCAN = 8;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pageOf = row => Math.floor(row / PAGE) * PAGE;
let serial = 0;

function countOf(count, height) {
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(count * height))
    throw new RangeError("Expected a nonnegative row count within safe pixel coordinates");
  return count;
}

// Leave both ends uncompressed. A wheel or trackpad moves within
// a segment at 1:1. A thumb jump picks a new segment on the full logical axis.
function project(y, from, to) {
  if (from === to || y <= EDGE) return y;
  if (y >= from - EDGE) return to - (from - y);
  return EDGE + (y - EDGE) * (to - 2 * EDGE) / (from - 2 * EDGE);
}

export function createGrid(container, options) {
  const {load, edit, sort, filter, select, error, rowHeight = 32, label = "Data"} = options;
  let count = countOf(options.rowCount, rowHeight);
  if (!Number.isInteger(rowHeight) || rowHeight < 24 || rowHeight > 512)
    throw new RangeError("Expected a row height from 24 to 512 pixels");
  if (typeof load !== "function" || !Array.isArray(options.columns) || !options.columns.length)
    throw new TypeError("Expected a load function and at least one column");
  const columns = options.columns.map(({key, label, align = "start", width, editable}) => {
    if (typeof key !== "string" || !key || typeof label !== "string")
      throw new TypeError("Expected a column key and label");
    if (width != null && (!Number.isFinite(width) || width <= 0))
      throw new RangeError("Expected a positive column width in pixels");
    return {key, label, align, editable: !!(editable && edit),
      width: width == null ? null : clamp(Math.round(width), 64, 4096)};
  });

  const doc = container.ownerDocument;
  const id = "cap-grid-" + ++serial;
  function node(className, role, tag = "div") {
    const el = doc.createElement(tag);
    el.className = "cap-grid-" + className;
    if (role) el.setAttribute("role", role);
    return el;
  }
  const root = node("root"), view = node("view", "grid");
  const head = node("head", "row"), body = node("body", "rowgroup");
  const empty = node("empty"), status = node("status", "status"), help = node("help");
  root.style.setProperty("--cg-height", rowHeight + "px");
  view.tabIndex = 0;
  view.setAttribute("aria-label", label);
  view.setAttribute("aria-colcount", columns.length);
  help.id = id + "-help";
  view.setAttribute("aria-describedby", help.id);
  head.setAttribute("aria-rowindex", 1);
  help.textContent = "Use arrow keys to move. Move up from the first row to the headers. " +
    "In a header, Shift plus left or right resizes the column." +
    (sort ? " Enter sorts." : "") + (edit ? " F2 or Enter edits a writable cell." : "");
  empty.textContent = "No rows";
  view.append(head, body);
  root.append(view, empty, status, help);

  let disposed = false, frame = 0, generation = 0, changing = false, order = null;
  let row = count ? 0 : -1, col = 0, editor = null, current = null;
  let y = 0, physical = 0, maxY = 0, maxPhysical = 0, height = 0;
  const rows = new Map(), pages = new Map(), pending = new Map(), saving = new Set();

  function schedule() {
    if (disposed || frame) return;
    // WebKit suspends animation frames for offscreen windows. Allow initial
    // content and pending responses to settle before a snapshot or reveal.
    frame = doc.hidden ? -setTimeout(render, 0) : requestAnimationFrame(render);
  }

  function report(message, reason) {
    status.textContent = message;
    error?.(reason);
  }

  function layout() {
    root.style.setProperty("--cg-columns",
      columns.map(c => c.width ? c.width + "px" : "minmax(144px, 1fr)").join(" "));
    const minimum = columns.reduce((sum, c) => sum + (c.width || 144), 0);
    head.style.minWidth = body.style.minWidth = minimum + "px";
  }

  function resize(index, width) {
    columns[index].width = clamp(Math.round(width), 64, 4096);
    layout();
  }

  columns.forEach((column, index) => {
    const cell = node("heading", "columnheader");
    cell.id = id + "-h" + index;
    cell.setAttribute("aria-colindex", index + 1);
    cell.style.textAlign = column.align;
    const title = node("label", null, sort ? "button" : "span");
    title.textContent = column.label;
    if (sort) {
      title.type = "button";
      title.tabIndex = -1;
      title.title = "Sort by " + column.label;
      title.onclick = () => {
        view.focus({preventScroll: true});
        move(-1, index);
        sortBy(index);
      };
    }
    const handle = node("handle");
    handle.setAttribute("aria-hidden", "true");
    handle.title = "Drag to resize or use Shift + ← / → in the header";
    let drag;
    handle.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      drag = {x: event.clientX, width: cell.offsetWidth};
    };
    handle.onpointermove = event => {
      if (drag && handle.hasPointerCapture(event.pointerId))
        resize(index, drag.width + event.clientX - drag.x);
    };
    handle.onlostpointercapture = () => { drag = null; };
    cell.append(title, handle);
    head.append(cell);
  });
  layout();
  container.replaceChildren(root);

  function position(target) {
    y = clamp(target, 0, maxY);
    view.scrollTop = Math.round(project(y, maxY, maxPhysical));
    physical = view.scrollTop;
  }

  function measure() {
    if (disposed) return;
    height = Math.max(1, view.clientHeight - head.offsetHeight);
    maxY = Math.max(0, count * rowHeight - height);
    maxPhysical = Math.max(0, Math.min(RANGE, count * rowHeight) - height);
    position(y);
    schedule();
  }

  function readScroll() {
    const next = clamp(view.scrollTop, 0, maxPhysical);
    const delta = next - physical;
    if (!delta) return;
    physical = next;
    if (next === 0 || next === maxPhysical || Math.abs(delta) > 8192)
      y = project(next, maxPhysical, maxY);
    else y = clamp(y + delta, 0, maxY);
    // Recenter occasionally, away from the endpoints, without losing a pixel
    // of logical motion or scaling small deltas by the compression ratio.
    const drift = Math.abs(project(y, maxY, maxPhysical) - next);
    if (drift >= EDGE / 2 || (drift >= 1 && (y <= EDGE || y >= maxY - EDGE)))
      position(y);
  }

  async function request(offset) {
    const limit = Math.min(PAGE, count - offset);
    const ticket = {};
    pending.set(offset, ticket);
    try {
      const data = await load(offset, limit);
      if (pending.get(offset) !== ticket) return;
      if (!Array.isArray(data) || data.length !== limit ||
          data.findIndex(item => !item || typeof item !== "object") !== -1)
        throw new TypeError("Expected " + limit + " grid rows at offset " + offset);
      pages.set(offset, data.slice());
    } catch (reason) {
      if (pending.get(offset) !== ticket) return;
      pages.set(offset, null);
      report("Could not load rows. Press Enter on an unavailable cell to retry.", reason);
    } finally {
      if (pending.get(offset) === ticket) {
        pending.delete(offset);
        schedule();
      }
    }
  }

  function fetchWindow(start, end) {
    if (changing || start >= end) return;
    // Only schedule work for the latest window. Never queue intermediate
    // pages when a scroll gesture outruns the data source.
    const first = pageOf(start), last = pageOf(end - 1);
    for (let offset = first; offset <= last; offset += PAGE) {
      if (pages.has(offset)) {
        const data = pages.get(offset);
        pages.delete(offset);
        pages.set(offset, data);
      } else if (pending.size < CONCURRENCY && !pending.has(offset)) {
        void request(offset);
      }
    }
    const capacity = Math.max(CACHE, 1 + (last - first) / PAGE);
    while (pages.size > capacity) pages.delete(pages.keys().next().value);
  }

  function makeRow() {
    const el = node("row", "row");
    columns.forEach((column, index) => {
      const cell = node("cell", "gridcell");
      cell.dataset.column = index;
      cell.style.textAlign = column.align;
      cell.setAttribute("aria-colindex", index + 1);
      cell.setAttribute("aria-readonly", !column.editable);
      el.append(cell);
    });
    return {el};
  }

  function populate(entry, index) {
    const page = pages.get(pageOf(index));
    const record = page?.[index % PAGE];
    const {el} = entry;
    if (entry.index === index && entry.record === record && entry.failed === (page === null)) return;
    entry.index = index;
    entry.record = record;
    entry.failed = page === null;
    el.dataset.row = index;
    el.setAttribute("aria-rowindex", index + 2);
    el.setAttribute("aria-busy", page === undefined);
    columns.forEach(({key}, j) => {
      const cell = el.children[j];
      cell.id = id + "-" + index + "-" + j;
      if (cell === editor?.cell) return;
      cell.textContent = entry.failed ? (j ? "—" : "Unavailable") : String(record?.[key] ?? "");
      cell.title = cell.textContent;
    });
  }

  function highlight() {
    const next = row < 0 ? head.children[col] : rows.get(row)?.el.children[col];
    if (current !== next || (next && view.getAttribute("aria-activedescendant") !== next.id)) {
      current?.removeAttribute("aria-selected");
      current = next;
      if (next) {
        next.setAttribute("aria-selected", "true");
        view.setAttribute("aria-activedescendant", next.id);
      } else view.removeAttribute("aria-activedescendant");
    }
  }

  function render() {
    frame = 0;
    if (disposed) return;
    const previousY = y;
    readScroll();
    const first = Math.max(0, Math.floor(y / rowHeight) - OVERSCAN);
    const end = Math.min(count, Math.ceil((y + height) / rowHeight) + OVERSCAN);
    fetchWindow(first, end);
    // During momentum scrolling, read a few frames ahead without adding DOM
    // rows. Visible pages always get the available slots first.
    const delta = y - previousY;
    if (delta && Math.abs(delta) <= 8192 && !changing && pending.size < CONCURRENCY) {
      const ahead = Math.min(PAGE, Math.ceil(Math.abs(delta) * 3 / rowHeight));
      const target = delta > 0 ? end - 1 + ahead : first - ahead;
      const offset = pageOf(target);
      if (target >= 0 && target < count && !pages.has(offset) && !pending.has(offset))
        void request(offset);
    }
    const pool = [];
    for (const [index, entry] of rows) {
      if (index >= first && index < end) continue;
      if (editor && editor.index === index) {
        entry.el.style.top = "-512px";
        continue;
      }
      rows.delete(index);
      entry.el.remove();
      pool.push(entry);
    }
    // Preserve DOM order for assistive technology without detaching retained
    // rows (particularly the one containing a live text input).
    let before = editor && editor.index >= end ? rows.get(editor.index).el : null;
    for (let i = end - 1; i >= first; --i) {
      let entry = rows.get(i);
      if (!entry) {
        entry = pool.pop() || makeRow();
        rows.set(i, entry);
        body.insertBefore(entry.el, before);
      }
      const top = i * rowHeight - (y - physical);
      if (entry.el.style.top !== top + "px") entry.el.style.top = top + "px";
      populate(entry, i);
      before = entry.el;
    }
    highlight();
  }

  function reveal() {
    if (row >= 0) {
      const top = row * rowHeight;
      if (top < y) position(top);
      else if (top + rowHeight > y + height) position(top + rowHeight - height);
    }
    const cell = head.children[col];
    const left = cell.offsetLeft, right = left + cell.offsetWidth;
    if (left < view.scrollLeft) view.scrollLeft = left;
    else if (right > view.scrollLeft + view.clientWidth) view.scrollLeft = right - view.clientWidth;
  }

  function move(index, column) {
    row = clamp(index, -1, count - 1);
    col = clamp(column, 0, columns.length - 1);
    reveal();
    schedule();
    if (row >= 0) select?.(row, columns[col].key);
  }

  function closeEditor(focus) {
    if (!editor) return;
    const {input, cell, original} = editor;
    editor = null;
    input.onblur = null;
    cell.textContent = original;
    if (focus) view.focus({preventScroll: true});
    schedule();
  }

  async function commit(focus) {
    if (!editor) return;
    const {input, index, column, original, token} = editor;
    const version = generation, value = input.value;
    closeEditor(focus);
    if (value === original) return;
    saving.add(token);
    status.textContent = "";
    try {
      await edit(index, column.key, value);
      if (disposed || version !== generation) return;
      const offset = pageOf(index), page = pages.get(offset);
      // A page evicted and requested again during the write may have been
      // read before the commit. Discard that read and ask for a fresh copy.
      pending.delete(offset);
      if (page) page[index % PAGE] = {...page[index % PAGE], [column.key]: value};
      schedule();
    } catch (reason) {
      if (!disposed && version === generation) report("Could not save the change.", reason);
    } finally {
      if (version === generation) saving.delete(token);
    }
  }

  function beginEdit() {
    const entry = rows.get(row), column = columns[col];
    if (entry?.failed) {
      pages.delete(pageOf(row));
      status.textContent = "";
      schedule();
      return;
    }
    const token = row + "/" + col;
    if (!entry?.record || !pages.get(pageOf(row)) || !column.editable ||
        editor || saving.has(token) || changing) return;
    reveal();
    const cell = entry.el.children[col], input = node("editor", null, "input");
    input.setAttribute("aria-label", column.label + ", row " + (row + 1));
    input.value = cell.textContent;
    editor = {input, cell, column, index: row, original: input.value, token};
    input.onblur = () => commit(false);
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === "Escape") closeEditor(true);
      else if (event.key === "Enter") void commit(true);
      else return;
      event.preventDefault();
    };
    cell.replaceChildren(input);
    input.focus({preventScroll: true});
    input.select();
  }

  function invalidate() {
    ++generation;
    closeEditor(doc.activeElement === editor?.input);
    pages.clear();
    pending.clear();
    saving.clear();
    status.textContent = "";
  }

  function refresh(rowCount = count) {
    if (disposed) return;
    count = countOf(rowCount, rowHeight);
    invalidate();
    changing = false;
    row = clamp(row, -1, count - 1);
    view.setAttribute("aria-rowcount", count + 1);
    view.setAttribute("aria-busy", "false");
    body.style.height = Math.min(RANGE, count * rowHeight) + "px";
    empty.hidden = count > 0;
    measure();
  }

  async function change(callback, ...args) {
    if (!callback || disposed) return;
    invalidate();
    const version = generation;
    changing = true;
    view.setAttribute("aria-busy", "true");
    schedule();
    try {
      const result = await callback(...args);
      if (version !== generation || disposed) return;
      y = 0;
      if (row >= 0) row = 0;
      refresh(callback === filter && typeof result === "number" ? result : count);
    } catch (reason) {
      if (version !== generation || disposed) return;
      if (callback === sort && order) {
        head.children[order.index].removeAttribute("aria-sort");
        order = null;
      }
      refresh();
      report("Could not update the grid.", reason);
    }
  }

  function sortBy(index) {
    if (!sort) return;
    const direction = order?.index === index && order.direction === "asc" ? "desc" : "asc";
    if (order) head.children[order.index].removeAttribute("aria-sort");
    order = {index, direction};
    head.children[index].setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
    void change(sort, columns[index].key, direction);
  }

  view.onscroll = schedule;
  view.onkeydown = event => {
    if (event.target !== view || event.altKey || event.isComposing) return;
    const {key, shiftKey, ctrlKey, metaKey} = event;
    const command = ctrlKey || metaKey;
    const page = Math.max(1, Math.floor(height / rowHeight) - 1);
    if (row < 0 && shiftKey && (key === "ArrowLeft" || key === "ArrowRight")) {
      resize(col, head.children[col].offsetWidth + (key === "ArrowLeft" ? -10 : 10));
      reveal();
    } else if (key === "ArrowUp") move(command ? 0 : row - 1, col);
    else if (key === "ArrowDown") move(command ? count - 1 : row + 1, col);
    else if (key === "ArrowLeft") move(row, command ? 0 : col - 1);
    else if (key === "ArrowRight") move(row, command ? columns.length - 1 : col + 1);
    else if (key === "Home") move(command ? 0 : row, 0);
    else if (key === "End") move(command ? count - 1 : row, columns.length - 1);
    else if (key === "PageDown") move(row + page, col);
    else if (key === "PageUp") move(Math.max(0, row - page), col);
    else if (row < 0 && (key === "Enter" || key === " ")) sortBy(col);
    else if (row >= 0 && (key === "F2" || key === "Enter")) beginEdit();
    else return;
    event.preventDefault();
  };
  body.onclick = event => {
    const cell = event.target.closest(".cap-grid-cell");
    if (!cell || event.target === editor?.input) return;
    view.focus({preventScroll: true});
    move(Number(cell.parentElement.dataset.row), Number(cell.dataset.column));
  };
  body.ondblclick = event => {
    if (event.target.closest(".cap-grid-cell")) beginEdit();
  };
  const observer = new ResizeObserver(measure);
  observer.observe(view);
  observer.observe(head);
  refresh(count);

  return {
    refresh,
    filter: query => change(filter, query),
    scrollTo(index) {
      if (disposed || !count) return;
      if (!Number.isSafeInteger(index)) throw new RangeError("Expected an integer row index");
      position(clamp(index, 0, count - 1) * rowHeight);
      schedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      if (frame < 0) clearTimeout(-frame);
      else if (frame) cancelAnimationFrame(frame);
      invalidate();
      rows.clear();
      root.remove();
    },
  };
}
