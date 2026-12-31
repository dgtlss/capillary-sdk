(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryTreeTable = function CapillaryTreeTable(host, options) {
    const { label, columns, rowHeight = 34, empty = "No rows", onSelect, onActivate } = options;
    if (!columns.length || columns.some(column => !column.key))
      throw new TypeError("Expected columns with nonempty keys.");
    if (!Number.isInteger(rowHeight) || rowHeight < 24 || rowHeight > 512)
      throw new RangeError("Expected a row height from 24 to 512.");

    const id = "cui-tt-" + ++sequence + "-";
    const doc = host.ownerDocument;
    function element(className, role) {
      const el = doc.createElement("div");
      el.className = className;
      el.setAttribute("role", role);
      return el;
    }
    const view = element("cui-tree-table cui-view", "treegrid");
    const header = element("cui-head", "row"), body = element("cui-body", "rowgroup");
    const blank = element("cui-empty", "presentation");
    view.tabIndex = 0;
    view.setAttribute("aria-label", label);
    view.setAttribute("aria-readonly", "true");
    view.setAttribute("aria-colcount", columns.length);
    header.setAttribute("aria-rowindex", 1);
    blank.textContent = empty;
    const widths = columns.map((column, i) => {
      if (column.width == null) return i ? 100 : 170;
      if (!Number.isFinite(column.width) || column.width < 64) throw new RangeError("Expected widths of at least 64 pixels.");
      return column.width;
    });
    view.style.setProperty("--cui-tt-columns", widths.map((w, i) =>
      columns[i].width != null ? w + "px" : "minmax(" + w + "px, " + (i ? 1 : 2) + "fr)").join(" "));
    body.style.minWidth = header.style.minWidth = widths.reduce((a, b) => a + b) + "px";
    columns.forEach(column => {
      const cell = element("cui-cell", "columnheader");
      cell.textContent = column.label;
      if (column.align === "end") cell.style.textAlign = "end";
      header.append(cell);
    });
    view.append(header, body, blank);
    const expanded = new Set(options.expanded);
    let flat = [], nodes, index = -1, first, last, destroyed = false;
    const selected = () => flat[index]?.node;
    const height = () => Math.max(rowHeight, view.clientHeight - header.offsetHeight);

    function draw(i) {
      const { node, level, position, size } = flat[i];
      const row = element("cui-record cui-row", "row");
      row.id = id + i;
      row.dataset.index = i;
      row.style.top = i * rowHeight + "px";
      row.style.height = rowHeight + "px";
      row.setAttribute("aria-rowindex", i + 2);
      row.setAttribute("aria-level", level);
      row.setAttribute("aria-posinset", position);
      row.setAttribute("aria-setsize", size);
      row.setAttribute("aria-selected", i === index);
      columns.forEach((column, j) => {
        const cell = element("cui-cell", "gridcell");
        if (column.align === "end") cell.style.textAlign = "end";
        if (!j) {
          const arrow = element("cui-arrow", "presentation");
          arrow.style.marginInlineStart = Math.min((level - 1) * 16, widths[0] - 60) + "px";
          if (node.children?.length) {
            row.setAttribute("aria-expanded", expanded.has(node.id));
            arrow.classList.add("cui-branch");
          }
          cell.append(arrow);
        }
        const value = node[column.key];
        const text = doc.createElement("span");
        text.title = text.textContent = String((column.format ? column.format(value, node) : value) ?? "");
        cell.append(text);
        row.append(cell);
      });
      return row;
    }
    function paint(force = false) {
      const start = Math.max(0, Math.floor(view.scrollTop / rowHeight) - 4);
      const end = Math.min(flat.length, Math.ceil((view.scrollTop + height()) / rowHeight) + 4);
      if (!force && start === first && end === last) return;
      first = start;
      last = end;
      const rows = doc.createDocumentFragment();
      if (index >= 0 && index < start) rows.append(draw(index));
      for (let i = start; i < end; i++) rows.append(draw(i));
      if (index >= end) rows.append(draw(index));
      body.replaceChildren(rows);
      if (index < 0) view.removeAttribute("aria-activedescendant");
      else view.setAttribute("aria-activedescendant", id + index);
    }
    function move(i, notify = true) {
      const previous = index;
      index = Math.min(flat.length - 1, Math.max(0, i));
      const top = index * rowHeight;
      view.scrollTop = Math.max(top + rowHeight - height(), Math.min(top, view.scrollTop));
      paint(true);
      if (notify && index !== previous && index >= 0) onSelect?.(selected());
    }
    function set(next, selectedId = selected()?.id) {
      if (destroyed) return;
      nodes = next;
      flat = [];
      const stack = [{ group: nodes, offset: 0, parent: -1 }];
      while (stack.length) {
        const frame = stack[stack.length - 1];
        if (frame.offset >= frame.group.length) {
          stack.pop();
          continue;
        }
        const node = frame.group[frame.offset++];
        flat.push({ node, parent: frame.parent, level: stack.length, position: frame.offset, size: frame.group.length });
        if (node.children?.length && expanded.has(node.id))
          stack.push({ group: node.children, offset: 0, parent: flat.length - 1 });
      }
      view.setAttribute("aria-rowcount", flat.length + 1);
      body.style.height = flat.length * rowHeight + "px";
      blank.hidden = !!flat.length;
      move(flat.findIndex(item => item.node.id === selectedId), false);
    }
    function toggle() {
      const node = selected();
      if (!node?.children?.length) return;
      if (!expanded.delete(node.id)) expanded.add(node.id);
      set(nodes);
    }
    view.onclick = event => {
      const row = event.target.closest(".cui-row");
      if (row?.parentElement !== body) return;
      view.focus({ preventScroll: true });
      const node = flat[Number(row.dataset.index)].node;
      move(Number(row.dataset.index));
      if (selected() !== node) return;
      if (node.children?.length) toggle();
      else onActivate?.(node);
    };
    view.onkeydown = event => {
      if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      const page = Math.floor(height() / rowHeight);
      const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: flat.length - 1,
        PageUp: index - page, PageDown: index + page };
      const { node, parent } = flat[index];
      if (Object.hasOwn(moves, event.key)) move(moves[event.key]);
      else if (event.shiftKey && (event.key === "ArrowRight" || event.key === "ArrowLeft"))
        view.scrollLeft += event.key === "ArrowRight" ? 100 : -100;
      else if (event.key === "ArrowRight") {
        if (node.children?.length && !expanded.has(node.id)) toggle();
        else if (node.children?.length) move(index + 1);
      } else if (event.key === "ArrowLeft") {
        if (node.children?.length && expanded.has(node.id)) toggle();
        else if (parent >= 0) move(parent);
      } else if (event.key === "Enter" || event.key === " ") {
        if (node.children?.length) toggle();
        else onActivate?.(node);
      } else return;
      event.preventDefault();
    };
    view.onscroll = () => paint();
    host.replaceChildren(view);
    set(options.nodes, options.selected);
    const observer = new ResizeObserver(() => paint());
    observer.observe(view);
    return {
      get selected() { return selected(); },
      set,
      select(id) {
        const i = flat.findIndex(item => item.node.id === id);
        if (i >= 0) move(i);
        return i >= 0;
      },
      destroy() {
        destroyed = true;
        observer.disconnect();
        view.onscroll = view.onclick = view.onkeydown = null;
        nodes = flat = [];
        expanded.clear();
        body.replaceChildren();
        view.remove();
      },
    };
  };
})();
