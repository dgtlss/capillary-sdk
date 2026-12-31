globalThis.CapillaryTable = function CapillaryTable(host, options) {
  "use strict";
  const { label, columns, rows, empty = "No rows" } = options;
  if (!columns.length || columns.some(c => typeof c.key !== "string" || !c.key) ||
      new Set(columns.map(c => c.key)).size !== columns.length) {
    throw new TypeError("Expected distinct, nonempty column keys.");
  }

  const doc = host.ownerDocument;
  const root = doc.createElement("div");
  root.className = "cui-table";
  root.tabIndex = 0;
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", label);
  const table = doc.createElement("table");
  table.createCaption().textContent = label;
  const header = table.createTHead().insertRow();
  const body = table.createTBody();
  root.append(table);

  const sortable = new Map();
  const collator = new Intl.Collator(undefined, { numeric: true });
  let source, displayed, order, destroyed = false;
  for (const column of columns) {
    const cell = doc.createElement("th");
    cell.scope = "col";
    if (column.align === "end") cell.className = "cui-table-end";
    header.append(cell);
    if (column.sortable) {
      const button = doc.createElement("button");
      button.type = "button";
      button.textContent = column.label;
      button.setAttribute("aria-label", "Sort by " + column.label);
      button.onclick = () => sort(column.key);
      cell.append(button);
      sortable.set(column.key, cell);
    } else cell.textContent = column.label;
  }

  function compare(a, b) {
    // Keep numeric and text comparisons consistent for mixed columns.
    const numericA = typeof a === "number" && !Number.isNaN(a);
    const numericB = typeof b === "number" && !Number.isNaN(b);
    if (numericA !== numericB) return numericA ? -1 : 1;
    if (numericA) return a - b;
    return collator.compare(a ?? "", b ?? "");
  }

  function render(next, sort) {
    // Always start from source order so ties stay stable across column changes.
    const data = next.slice();
    if (sort) {
      const { key, direction } = sort;
      const sign = direction === "asc" ? 1 : -1;
      data.sort((a, b) => sign * compare(a[key], b[key]));
    }
    const fragment = doc.createDocumentFragment();
    for (const row of data) {
      const line = doc.createElement("tr");
      for (const column of columns) {
        const cell = line.insertCell();
        if (column.align === "end") cell.className = "cui-table-end";
        const value = row[column.key];
        cell.textContent = (column.format ? column.format(value, row) : value) ?? "";
      }
      fragment.append(line);
    }
    if (!data.length) {
      const line = doc.createElement("tr");
      const cell = line.insertCell();
      cell.colSpan = columns.length;
      cell.className = "cui-table-empty";
      cell.textContent = empty;
      fragment.append(line);
    }
    body.replaceChildren(fragment);
    if (order) sortable.get(order.key).removeAttribute("aria-sort");
    if (sort) sortable.get(sort.key).setAttribute("aria-sort", sort.direction === "asc" ? "ascending" : "descending");
    source = next;
    displayed = data;
    order = sort;
  }

  function set(next) {
    if (!destroyed) render(next.slice(), order);
  }
  function sort(key, direction) {
    if (destroyed) return;
    if (!sortable.has(key)) throw new RangeError("Expected a sortable column.");
    direction ??= order?.key === key && order.direction === "asc" ? "desc" : "asc";
    if (direction !== "asc" && direction !== "desc") throw new RangeError("Invalid sort direction.");
    render(source, { key, direction });
  }

  set(rows);
  host.replaceChildren(root);
  return {
    get rows() { return displayed.slice(); },
    set, sort,
    destroy() {
      destroyed = true;
      for (const cell of sortable.values()) cell.firstChild.onclick = null;
      sortable.clear();
      source = displayed = [];
      body.replaceChildren();
      root.remove();
    },
  };
};
