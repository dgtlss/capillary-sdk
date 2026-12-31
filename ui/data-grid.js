// Optional classic script for Capillary UI.
(() => {
  "use strict";

  let sequence = 0;
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  const range = 8_000_000, edge = 32_768;

  // Keep wheel motion unscaled at either end of the browser's scroll range.
  function project(y, from, to) {
    if (from === to || y <= edge) return y;
    if (from - y <= edge) return to - (from - y);
    return edge + (y - edge) * (to - 2 * edge) / (from - 2 * edge);
  }

  // Stable bottom-up merge. Compare cached keys, never reconstruct source
  // records in the comparison loop. Yield even inside the final large merge.
  async function ordered(indices, keys, direction, cancelled) {
    const n = indices.length;
    let scratch = new Uint32Array(n), deadline = performance.now() + 10;
    for (let size = 1; size < n; size *= 2) {
      for (let start = 0; start < n; start += size * 2) {
        const middle = Math.min(start + size, n), end = Math.min(middle + size, n);
        let a = start, b = middle;
        for (let j = start; j < end; j++) {
          const left = keys[indices[a]], right = keys[indices[b]];
          const after = direction === "asc" ? left > right : left < right;
          scratch[j] = b === end || (a < middle && !after) ? indices[a++] : indices[b++];
          if ((j & 16383) === 16383 && performance.now() >= deadline) {
            await pause();
            if (cancelled()) return;
            deadline = performance.now() + 10;
          }
        }
      }
      [indices, scratch] = [scratch, indices];
    }
    return indices;
  }

  globalThis.CapillaryDataGrid = function (host, options) {
    const { columns, rows, rowHeight = 32, label = "Data", onEdit, onSelect } = options;
    const total = rows ? rows.length : options.rowCount;
    const getRow = rows ? i => rows[i] : options.getRow;
    if (!Number.isInteger(total) || total < 0 || total > 0xffffffff || typeof getRow !== "function")
      throw new TypeError("Supply rows or a nonnegative rowCount and getRow.");
    if (!Number.isInteger(rowHeight) || rowHeight < 24 || rowHeight > 512)
      throw new RangeError("Expected a row height from 24 to 512.");
    if (!columns?.length || columns.some(c => !c.key || typeof c.key !== "string" ||
        (c.width != null && (!Number.isFinite(c.width) || c.width <= 0))) ||
        new Set(columns.map(c => c.key)).size !== columns.length)
      throw new TypeError("Expected distinct column keys and positive widths.");

    const id = "cui-dg-" + ++sequence;
    function node(className, role, tag = "div") {
      const el = host.ownerDocument.createElement(tag);
      el.className = className;
      if (role) el.setAttribute("role", role);
      return el;
    }
    const root = node("cui-data-grid"), tools = node("cui-dg-tools");
    const search = node("cui-input cui-dg-search", null, "input");
    const count = node("cui-dg-count", "status"), error = node("cui-dg-error", "alert");
    const view = node("cui-dg-view", "grid"), head = node("cui-dg-head", "row");
    const body = node("cui-dg-body", "rowgroup"), empty = node("cui-dg-empty");
    const help = node("cui-sr-only");
    search.type = "search";
    search.placeholder = "Filter rows";
    search.setAttribute("aria-label", "Filter " + label);
    help.id = id + "-help";
    help.textContent = "Use arrow keys to move. Up from the first row reaches the headers. " +
      "Enter sorts a header or edits a writable cell. Escape cancels an edit.";
    error.id = id + "-error";
    view.tabIndex = 0;
    view.setAttribute("aria-label", label);
    view.setAttribute("aria-describedby", help.id);
    view.setAttribute("aria-colcount", columns.length);
    head.setAttribute("aria-rowindex", "1");
    empty.textContent = "No rows";
    tools.append(search, count);
    view.append(head, body);
    root.append(tools, error, help, view, empty);
    root.style.setProperty("--cui-dg-height", rowHeight + "px");
    const tracks = columns.map(c => c.width == null ? "minmax(128px, 1fr)" : clamp(c.width, 64, 4096) + "px");
    root.style.setProperty("--cui-dg-columns", tracks.join(" "));
    const minimum = columns.reduce((w, c) => w + (c.width == null ? 128 : clamp(c.width, 64, 4096)), 0);
    head.style.minWidth = body.style.minWidth = minimum + "px";

    let indices, order, filter = "", desiredOrder, generation = 0, timer, destroyed = false;
    let row = total ? 0 : -1, col = 0, draft, active;
    let y = 0, physical = 0, maxY = 0, maxScroll = 0, height = 0;
    const mounted = new Map(), edits = new Map();
    const length = () => indices ? indices.length : total;
    const source = i => indices ? indices[i] : i;
    function record(i) {
      const original = getRow(i);
      return edits.has(i) ? { ...original, ...edits.get(i) } : original;
    }
    function display(c, item, i) {
      const value = item[c.key];
      return String((c.format ? c.format(value, item, i) : value) ?? "");
    }

    columns.forEach((c, j) => {
      const cell = node("cui-dg-cell", "columnheader");
      cell.id = id + "-h" + j;
      cell.style.textAlign = c.align || "start";
      if (c.sortable === false) cell.textContent = c.label;
      else {
        const button = node("cui-sort", null, "button");
        button.type = "button";
        button.tabIndex = -1;
        button.textContent = c.label;
        button.onclick = () => {
          view.focus({ preventScroll: true });
          select(-1, c.key);
          void sort(c.key);
        };
        cell.append(button);
      }
      head.append(cell);
    });

    function mount(i) {
      if (mounted.has(i)) return mounted.get(i);
      const line = node("cui-dg-row", "row");
      const index = source(i), item = record(index);
      line.dataset.row = i;
      line.setAttribute("aria-rowindex", i + 2);
      columns.forEach((c, j) => {
        const cell = node("cui-dg-cell", "gridcell");
        cell.id = id + "-" + i + "-" + j;
        cell.dataset.col = j;
        cell.setAttribute("aria-readonly", !c.editable);
        cell.style.textAlign = c.align || "start";
        cell.textContent = display(c, item, index);
        line.append(cell);
      });
      // Preserve reading order when scrolling backwards through the window.
      let before = body.lastElementChild;
      while (before && Number(before.dataset.row) > i) before = before.previousElementSibling;
      if (before) before.after(line);
      else body.prepend(line);
      mounted.set(i, line);
      return line;
    }
    function render() {
      const first = Math.max(0, Math.floor(y / rowHeight) - 5);
      const last = Math.min(length(), Math.ceil((y + height) / rowHeight) + 5);
      if (active) active.removeAttribute("aria-selected");
      for (const [i, line] of mounted) {
        if ((i < first || i >= last) && i !== row) {
          line.remove();
          mounted.delete(i);
        }
      }
      for (let i = first; i < last; i++) mount(i);
      active = row === -1 ? head.children[col] : mount(row).children[col];
      active.setAttribute("aria-selected", "true");
      view.setAttribute("aria-activedescendant", active.id);
      view.classList.toggle("cui-dg-offscreen", row >= 0 &&
        (row * rowHeight >= y + height || (row + 1) * rowHeight <= y));
      for (const [i, line] of mounted) {
        // Keep the active descendant mounted, even far outside this window.
        const offset = i * rowHeight - y;
        line.style.top = (physical + clamp(offset, -rowHeight * 6, height + rowHeight * 5)) + "px";
      }
    }
    function position(target) {
      y = clamp(target, 0, maxY);
      view.scrollTop = Math.round(project(y, maxY, maxScroll));
      physical = view.scrollTop;
    }
    function measure() {
      if (destroyed) return;
      height = Math.max(1, view.clientHeight - head.offsetHeight);
      maxY = Math.max(0, length() * rowHeight - height);
      maxScroll = Math.max(0, Math.min(range, length() * rowHeight) - height);
      position(y);
      render();
    }
    view.onscroll = () => {
      const next = clamp(view.scrollTop, 0, maxScroll), delta = next - physical;
      if (!delta || destroyed) return;
      physical = next;
      y = next === 0 || next === maxScroll || Math.abs(delta) > 4096 ?
        project(next, maxScroll, maxY) : clamp(y + delta, 0, maxY);
      const drift = Math.abs(project(y, maxY, maxScroll) - next);
      if (drift > edge / 2 || (drift >= 1 && (y < edge || y > maxY - edge))) position(y);
      render();
    };

    function update(nextRow) {
      row = length() ? clamp(nextRow, -1, length() - 1) : -1;
      mounted.clear();
      body.replaceChildren();
      body.style.height = Math.min(range, length() * rowHeight) + "px";
      view.setAttribute("aria-rowcount", length() + 1);
      empty.hidden = !!length();
      empty.textContent = filter ? "No matching rows" : "No rows";
      count.textContent = length().toLocaleString() + (filter ? " of " + total.toLocaleString() : "") +
        (total === 1 ? " row" : " rows");
      columns.forEach((c, j) => {
        const cell = head.children[j];
        if (c.key === order?.key) cell.setAttribute("aria-sort", order.direction === "asc" ? "ascending" : "descending");
        else cell.removeAttribute("aria-sort");
      });
      y = Math.max(0, row) * rowHeight;
      measure();
    }

    async function query(keep) {
      clearTimeout(timer);
      const request = ++generation, cancelled = () => destroyed || request !== generation;
      const next = desiredOrder, needle = search.value.trim().toLowerCase();
      error.textContent = "";
      view.setAttribute("aria-busy", "true");
      count.textContent = needle ? "Filtering…" : "Sorting…";
      try {
        let result;
        if (needle || next) {
          let matches = 0, deadline = performance.now() + 10;
          const keys = next && [];
          result = new Uint32Array(total);
          for (let i = 0; i < total; i++) {
            const item = record(i);
            if (!needle || columns.some(c => display(c, item, i).toLowerCase().includes(needle))) {
              result[matches++] = i;
              if (next) keys[i] = item[next.key] ?? "";
            }
            if ((i & 1023) === 1023 && performance.now() >= deadline) {
              await pause();
              if (cancelled()) return;
              deadline = performance.now() + 10;
            }
          }
          result = result.subarray(0, matches);
          if (next) result = await ordered(result, keys, next.direction, cancelled);
        }
        if (cancelled()) return;
        if (draft) finish(false);
        indices = result;
        order = next;
        filter = needle;
        const retained = keep == null ? -1 : indices ? indices.indexOf(keep) : keep;
        update(retained < 0 ? 0 : retained);
      } catch (reason) {
        if (!cancelled()) {
          desiredOrder = order;
          count.textContent = length().toLocaleString() + " rows";
          error.textContent = reason.message || "Could not update rows.";
        }
      } finally {
        if (!cancelled()) view.removeAttribute("aria-busy");
      }
    }
    function sort(key, direction) {
      const column = columns.find(c => c.key === key);
      if (!column || column.sortable === false) throw new RangeError("Expected a sortable column.");
      direction ??= desiredOrder?.key === key && desiredOrder.direction === "asc" ? "desc" : "asc";
      if (direction !== "asc" && direction !== "desc") throw new RangeError("Expected asc or desc.");
      desiredOrder = { key, direction };
      return query();
    }
    search.oninput = () => {
      generation++;
      clearTimeout(timer);
      timer = setTimeout(() => query(), 120);
    };
    search.onkeydown = event => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        void query();
      }
    };

    function select(i, key = columns[col].key) {
      const target = columns.findIndex(c => c.key === key);
      if (target < 0 || !Number.isInteger(i)) throw new RangeError("Expected an integer position and column key.");
      if (draft && !finish(true)) return;
      col = target;
      row = clamp(i, -1, length() - 1);
      if (row >= 0) {
        const top = row * rowHeight;
        if (top < y || top + rowHeight > y + height) position(top < y ? top : top + rowHeight - height);
      }
      render();
      const cell = head.children[col].getBoundingClientRect(), bounds = view.getBoundingClientRect();
      const left = bounds.left + view.clientLeft;
      view.scrollLeft += Math.min(0, cell.left - left) || Math.max(0, cell.right - left - view.clientWidth);
      if (row >= 0) onSelect?.(source(row), key);
    }

    function edit() {
      const c = columns[col];
      if (row < 0 || !c.editable || draft || view.hasAttribute("aria-busy")) return;
      const index = source(row), input = node("cui-dg-edit", null, "input");
      input.defaultValue = record(index)[c.key] ?? "";
      input.setAttribute("aria-label", c.label + ", row " + (row + 1));
      input.setAttribute("aria-describedby", error.id);
      error.textContent = "";
      draft = { input, index, c, cell: active, previous: active.textContent };
      input.onkeydown = event => {
        if (event.isComposing || (event.key !== "Escape" && event.key !== "Enter")) return;
        event.preventDefault();
        event.stopPropagation();
        if (finish(event.key === "Enter")) view.focus({ preventScroll: true });
      };
      input.onblur = () => { if (!finish(true)) finish(false, true); };
      active.replaceChildren(input);
      input.focus({ preventScroll: true });
      input.select();
    }
    function finish(save, keepError = false) {
      if (!draft) return true;
      const { input, index, c, cell, previous } = draft;
      let text = previous;
      const changed = save && input.value !== input.defaultValue;
      if (changed) {
        try {
          const value = c.parse ? c.parse(input.value) : input.value;
          const patch = { ...edits.get(index), [c.key]: value };
          text = display(c, { ...getRow(index), ...patch }, index);
          onEdit?.(index, c.key, value);
          edits.set(index, patch);
        } catch (reason) {
          input.setAttribute("aria-invalid", "true");
          error.textContent = reason.message || "Could not save the cell.";
          return false;
        }
      }
      if (!keepError) error.textContent = "";
      draft = null;
      input.onblur = null;
      cell.textContent = text;
      if (changed && (order || filter)) void query(index);
      return true;
    }
    body.onclick = event => {
      const cell = event.target.closest("[data-col]");
      if (!cell || event.target === draft?.input) return;
      view.focus({ preventScroll: true });
      select(Number(cell.parentNode.dataset.row), columns[cell.dataset.col].key);
      if (event.detail === 2) edit();
    };
    view.onkeydown = event => {
      if (event.target !== view || event.altKey) return;
      let i = row, j = col;
      const page = Math.max(1, Math.floor(height / rowHeight) - 1);
      switch (event.key) {
        case "ArrowDown": i++; break;
        case "ArrowUp": i--; break;
        case "ArrowRight": j++; break;
        case "ArrowLeft": j--; break;
        case "Home": j = 0; if (event.ctrlKey || event.metaKey) i = 0; break;
        case "End": j = columns.length - 1; if (event.ctrlKey || event.metaKey) i = length() - 1; break;
        case "PageUp": i = Math.max(0, i - page); break;
        case "PageDown": i += page; break;
        case "Enter": case " ": case "F2":
          event.preventDefault();
          if (i === -1 && event.key !== "F2") head.children[j].firstElementChild?.click();
          else if (event.key !== " ") { select(i); edit(); }
          return;
        default: return;
      }
      event.preventDefault();
      select(i, columns[clamp(j, 0, columns.length - 1)].key);
    };

    host.replaceChildren(root);
    update(0);
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return {
      get rowCount() { return length(); },
      sort, select,
      filter(text) { search.value = text; return query(); },
      scrollTo(i) {
        if (!Number.isInteger(i)) throw new RangeError("Expected an integer position.");
        position(i * rowHeight);
        render();
      },
      destroy() {
        destroyed = true;
        clearTimeout(timer);
        observer.disconnect();
        if (draft) finish(false);
        root.remove();
        edits.clear();
        mounted.clear();
        indices = undefined;
      },
    };
  };
})();
