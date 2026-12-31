// Capillary UI • ordinary deferred script, no bridge or framework required.
(() => {
  "use strict";

  let sequence = 0;
  const uid = () => "cui-" + ++sequence;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  function element(tag, className, attrs = {}) {
    const node = document.createElement(tag);
    node.className = className;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  }

  function theme(mode = "system", platform = globalThis.capillary?.app?.platform, root = document.documentElement) {
    root.classList.add("cui");
    root.dataset.theme = mode;
    root.dataset.platform = platform || "generic";
  }

  function split(host, { label, size = 220, min = 140, max = 480, reserve = 260 }) {
    if (host.children.length !== 2) throw new Error("A split needs exactly two panels.");
    const first = host.children[0];
    const bar = element("div", "cui-divider", {
      role: "separator", tabindex: 0, "aria-label": label, "aria-orientation": "vertical",
      "aria-controls": first.id ||= uid(),
    });
    host.classList.add("cui-split");
    first.after(bar);
    const initial = size;
    let current, lower, upper, drag;
    function layout() {
      upper = Math.max(0, Math.min(max, host.clientWidth - bar.offsetWidth - reserve));
      lower = Math.min(min, upper);
      current = clamp(size, lower, upper);
      first.style.flexBasis = current + "px";
      for (const [key, value] of [["min", lower], ["max", upper], ["now", current]]) {
        bar.setAttribute("aria-value" + key, String(value));
      }
    }
    function resize(next) {
      size = clamp(Math.round(next), min, max);
      layout();
    }
    const direction = () => getComputedStyle(host).direction === "rtl" ? -1 : 1;
    bar.onpointerdown = e => {
      if (e.button || !e.isPrimary) return;
      layout();
      bar.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, size: current };
    };
    bar.onpointermove = e => {
      if (drag && bar.hasPointerCapture(e.pointerId)) resize(drag.size + direction() * (e.clientX - drag.x));
    };
    bar.onlostpointercapture = () => { drag = null; };
    bar.ondblclick = () => resize(initial);
    bar.onkeydown = e => {
      // Native window resizing can precede the next ResizeObserver delivery.
      layout();
      const step = direction() * (e.shiftKey ? 40 : 10);
      const moves = { ArrowLeft: current - step, ArrowRight: current + step, Home: lower, End: upper, Enter: initial };
      if (Object.hasOwn(moves, e.key)) {
        e.preventDefault();
        resize(moves[e.key]);
      }
    };
    const observer = new ResizeObserver(layout);
    observer.observe(host);
    layout();
    return {
      resize,
      get size() { return current; },
      destroy() {
        observer.disconnect();
        bar.remove();
        host.classList.remove("cui-split");
        first.style.removeProperty("flex-basis");
      },
    };
  }

  // Fixed-height virtualisation shared by tree and table. Keep the active
  // descendant mounted even if the user scrolls away from the selection.
  function viewport(host, { label, rowHeight = 34, empty = "No items", onSelect, onActivate }, role, draw, header) {
    if (!Number.isFinite(rowHeight) || rowHeight < 24) throw new RangeError("Expected a row height of at least 24 pixels.");
    const id = uid();
    const body = element("div", "cui-body", { role: role === "grid" ? "rowgroup" : "presentation" });
    const blank = element("div", "cui-empty", { role: "presentation" });
    blank.textContent = empty;
    host.classList.add("cui-view");
    host.setAttribute("role", role);
    host.setAttribute("aria-label", label);
    host.tabIndex = 0;
    host.replaceChildren(...(header ? [header] : []), body, blank);
    let rows = [], index = -1, start = -1, end = -1;
    const height = () => Math.max(rowHeight, host.clientHeight - (header?.offsetHeight || 0));
    function paint(force = false) {
      const from = Math.max(0, Math.floor(host.scrollTop / rowHeight) - 4);
      const to = Math.min(rows.length, Math.ceil((host.scrollTop + height()) / rowHeight) + 4);
      if (!force && start === from && end === to) return;
      start = from;
      end = to;
      const fragment = document.createDocumentFragment();
      function add(i) {
        const row = draw(rows[i], i);
        row.classList.add("cui-row");
        row.style.top = i * rowHeight + "px";
        row.style.height = rowHeight + "px";
        row.dataset.index = i;
        row.id = id + "-" + i;
        row.setAttribute("aria-selected", String(i === index));
        fragment.append(row);
      }
      if (index >= 0 && index < from) add(index);
      for (let i = from; i < to; ++i) add(i);
      if (index >= to) add(index);
      body.replaceChildren(fragment);
      if (index < 0) host.removeAttribute("aria-activedescendant");
      else host.setAttribute("aria-activedescendant", id + "-" + index + (api.column == null ? "" : "-" + api.column));
    }
    function reveal() {
      const y = index * rowHeight;
      if (y < host.scrollTop) host.scrollTop = y;
      else if (y + rowHeight > host.scrollTop + height()) host.scrollTop = y + rowHeight - height();
    }
    function set(next, selected = 0) {
      rows = next;
      index = rows.length ? clamp(selected, 0, rows.length - 1) : -1;
      body.style.height = rows.length * rowHeight + "px";
      blank.hidden = Boolean(rows.length);
      if (header) host.setAttribute("aria-rowcount", String(rows.length + 1));
      reveal();
      paint(true);
    }
    function select(next) {
      if (!rows.length) return;
      const previous = index;
      index = clamp(next, 0, rows.length - 1);
      reveal();
      paint(true);
      if (index !== previous) onSelect?.(rows[index], index);
    }
    const events = new AbortController();
    const listen = (type, fn) => host.addEventListener(type, fn, { signal: events.signal });
    listen("scroll", () => paint());
    listen("focus", reveal);
    listen("click", e => {
      const row = e.target.closest(".cui-row");
      if (!row || row.parentElement !== body) return;
      host.focus({ preventScroll: true });
      if (api.column != null) {
        const cell = e.target.closest(".cui-cell");
        if (cell) api.column = Number(cell.dataset.column);
      }
      select(Number(row.dataset.index));
      if (role === "tree" && e.target.closest(".cui-branch")) api.toggle();
      else onActivate?.(rows[index], index);
    });
    listen("keydown", e => {
      if (e.target !== host || e.altKey || e.metaKey || e.ctrlKey || !rows.length) return;
      const page = Math.floor(height() / rowHeight);
      const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1,
        PageUp: index - page, PageDown: index + page };
      if (Object.hasOwn(moves, e.key)) select(moves[e.key]);
      else if (e.key === "Enter" || e.key === " ") onActivate?.(rows[index], index);
      else if (!api.navigate?.(e.key)) return;
      e.preventDefault();
    });
    const observer = new ResizeObserver(() => paint(Boolean(api.fit?.())));
    observer.observe(host);
    const api = {
      set, select, id, get index() { return index; },
      destroy() {
        observer.disconnect();
        events.abort();
        host.replaceChildren();
        host.classList.remove("cui-view");
        for (const key of ["aria-label", "aria-rowcount", "aria-colcount", "aria-activedescendant", "role", "tabindex"]) host.removeAttribute(key);
      },
    };
    return api;
  }

  function table(host, options, cells = false) {
    const { columns, rows = [], sort } = options;
    if (cells && !columns.length) throw new RangeError("A grid needs columns.");
    if (sort && !columns[sort.column]?.compare) throw new RangeError("Expected a sortable column.");
    const header = element("div", "cui-head", { role: "row", "aria-rowindex": 1 });
    const template = columns.map(column => column.width || "minmax(0, 1fr)").join(" ");
    header.style.gridTemplateColumns = template;
    let source, displayed, order;
    columns.forEach((column, i) => {
      const cell = element("div", "cui-cell", { role: "columnheader", "aria-colindex": i + 1 });
      if (column.compare) {
        const button = element("button", "cui-sort", { type: "button", "aria-label": "Sort by " + column.label });
        button.textContent = column.label;
        button.onclick = () => changeSort(i);
        cell.append(button);
      } else cell.textContent = column.label;
      header.append(cell);
    });
    const navigation = cells && !options.onActivate ? { ...options, onActivate: () => api.edit() } : options;
    const view = viewport(host, navigation, "grid", (data, i) => {
      const row = element("div", "cui-record", { role: "row", "aria-rowindex": i + 2 });
      row.style.gridTemplateColumns = template;
      columns.forEach((column, j) => {
        const cell = element("div", "cui-cell", { role: "gridcell", "aria-colindex": j + 1 });
        if (cells) {
          cell.id = view.id + "-" + i + "-" + j;
          cell.dataset.column = j;
          if (i === view.index && j === view.column) cell.classList.add("cui-current");
        }
        cell.append(column.render(data, i));
        row.append(cell);
      });
      return row;
    }, header);
    host.setAttribute("aria-colcount", String(columns.length));
    function set(next, selectedIndex) {
      source = next;
      displayed = next;
      let index = selectedIndex ?? 0;
      if (order) {
        const { column, direction } = order;
        const compare = columns[column].compare;
        const sign = direction === "ascending" ? 1 : -1;
        displayed = next.slice().sort((a, b) => sign * compare(a, b));
        if (selectedIndex >= 0) index = displayed.indexOf(next[selectedIndex]);
      }
      view.set(displayed, index);
    }
    function changeSort(column, direction) {
      if (!columns[column]?.compare) throw new RangeError("Expected a sortable column.");
      direction ??= order?.column === column && order.direction === "ascending" ? "descending" : "ascending";
      if (direction !== "ascending" && direction !== "descending") throw new RangeError("Invalid sort direction.");
      if (order) header.children[order.column].removeAttribute("aria-sort");
      order = Object.freeze({ column, direction });
      header.children[column].setAttribute("aria-sort", direction);
      set(source, view.index < 0 ? undefined : source.indexOf(displayed[view.index]));
    }
    const api = {
      set, sort: changeSort, select: view.select, destroy: view.destroy,
      get index() { return view.index; },
      get selected() { return displayed[view.index]; },
      get rows() { return displayed; },
      get order() { return order; },
    };
    if (cells) {
      view.column = 0;
      // Responsive styles can hide secondary columns.
      const visible = i => header.children[i].offsetHeight > 0;
      view.fit = () => {
        if (visible(view.column)) return false;
        const first = columns.findIndex((_, i) => visible(i));
        if (first < 0) return false;
        view.column = first;
        return true;
      };
      api.edit = (column = view.column) => {
        const entry = api.selected;
        if (view.index < 0 || !columns[column]?.editor) return;
        return editor(columns[column].editor(entry, view.index));
      };
      view.navigate = key => {
        if (key === "F2") return Boolean(api.edit());
        if (key !== "ArrowLeft" && key !== "ArrowRight") return false;
        const step = (key === "ArrowLeft" ? -1 : 1) * (getComputedStyle(host).direction === "rtl" ? -1 : 1);
        for (let i = view.column + step; i >= 0 && i < columns.length; i += step) {
          if (!visible(i)) continue;
          view.column = i;
          view.select(view.index);
          host.querySelector(".cui-current")?.scrollIntoView({ block: "nearest", inline: "nearest" });
          break;
        }
        return true;
      };
    }
    source = rows;
    if (sort) changeSort(sort.column, sort.direction);
    else set(rows);
    return api;
  }

  function grid(host, options) { return table(host, options, true); }

  function tree(host, options) {
    const expanded = new Set(options.expanded);
    let nodes = options.nodes, flat;
    const view = viewport(host, {
      ...options,
      onSelect: item => options.onSelect?.(item.node),
      onActivate: item => {
        if (item.node.children?.length) view.toggle();
        else options.onActivate?.(item.node);
      },
    }, "tree", item => {
      const { node, level, position, count } = item;
      const row = element("div", "cui-item", { role: "treeitem", "aria-level": level,
        "aria-posinset": position, "aria-setsize": count });
      row.style.paddingInlineStart = (level - 1) * 16 + "px";
      const arrow = element("span", "cui-arrow", { "aria-hidden": true });
      if (node.children?.length) {
        row.setAttribute("aria-expanded", String(expanded.has(node.id)));
        arrow.classList.add("cui-branch");
      }
      row.append(arrow, options.render ? options.render(node) : node.label);
      return row;
    });
    function refresh(id) {
      flat = [];
      function visit(group, level, parent) {
        group.forEach((node, i) => {
          const index = flat.length;
          flat.push({ node, level, parent, position: i + 1, count: group.length });
          if (node.children?.length && expanded.has(node.id)) visit(node.children, level + 1, index);
        });
      }
      visit(nodes, 1, -1);
      view.set(flat, flat.findIndex(item => item.node.id === id));
    }
    view.toggle = () => {
      const node = flat[view.index].node;
      if (!node.children?.length) return;
      if (expanded.has(node.id)) expanded.delete(node.id);
      else expanded.add(node.id);
      refresh(node.id);
    };
    view.navigate = key => {
      const { node, parent } = flat[view.index];
      if (key === "ArrowLeft") {
        if (expanded.has(node.id) && node.children?.length) view.toggle();
        else if (parent >= 0) view.select(parent);
      } else if (key === "ArrowRight") {
        if (node.children?.length) {
          if (!expanded.has(node.id)) view.toggle();
          else view.select(view.index + 1);
        }
      } else return false;
      return true;
    };
    refresh(options.selected);
    return {
      set(next, id) { nodes = next; refresh(id); },
      select(id) {
        const i = flat.findIndex(item => item.node.id === id);
        if (i >= 0) view.select(i);
        return i >= 0;
      },
      get selected() { return flat[view.index]?.node; },
      destroy: view.destroy,
    };
  }

  function dialog({ title, content, onCancel }) {
    const heading = element("h2", "cui-title", { id: uid() });
    heading.textContent = title;
    const modal = element("dialog", "cui-dialog", { "aria-labelledby": heading.id });
    modal.append(heading, content);
    const previous = document.activeElement;
    modal.oncancel = event => {
      if (onCancel?.() === false) event.preventDefault();
    };
    modal.onclose = () => {
      modal.remove();
      if (document.activeElement === document.body && previous?.isConnected) previous.focus();
    };
    document.body.append(modal);
    modal.showModal();
    return modal;
  }

  function form({ title, fields, description, submit = "Save", danger = false, onSubmit }) {
    const form = element("form", "cui-form");
    if (description) {
      const info = element("p", "cui-description");
      info.textContent = description;
      form.append(info);
    }
    for (const field of fields) {
      const label = element("label", "cui-label");
      const control = element(field.options ? "select" : field.type === "textarea" ? "textarea" : "input", "cui-input");
      if (field.options) {
        for (const option of field.options) control.add(new Option(option, option));
      } else {
        if (field.type === "textarea") control.rows = field.rows || 4;
        else control.type = field.type || "text";
        if (field.maxLength) control.maxLength = field.maxLength;
        if (field.placeholder) control.placeholder = field.placeholder;
        if (field.inputMode) control.inputMode = field.inputMode;
      }
      control.name = field.name;
      if (field.value !== undefined) control.value = field.value;
      control.required = Boolean(field.required);
      if (field.validate) {
        control.oninput = () => control.setCustomValidity("");
        control.onchange = control.oninput;
      }
      label.append(field.label, control);
      form.append(label);
    }
    const error = element("div", "cui-error", { role: "alert" });
    const actions = element("div", "cui-actions");
    const cancel = element("button", "cui-button", { type: "button" });
    cancel.textContent = "Cancel";
    const save = element("button", "cui-button " + (danger ? "cui-danger" : "cui-primary"), { type: "submit" });
    save.textContent = submit;
    actions.append(cancel, save);
    form.append(error, actions);
    let busy = false;
    const modal = dialog({ title, content: form, onCancel: () => !busy });
    cancel.onclick = () => modal.close();
    form.onsubmit = async e => {
      e.preventDefault();
      if (busy) return;
      const values = Object.fromEntries(new FormData(form));
      for (const field of fields) {
        const message = field.validate?.(values[field.name]);
        if (!message) continue;
        const control = form.elements.namedItem(field.name);
        control.setCustomValidity(message);
        control.reportValidity();
        return;
      }
      busy = true;
      error.textContent = "";
      for (const control of form.elements) control.disabled = true;
      try {
        await onSubmit(values);
        modal.close("submit");
      } catch (reason) {
        busy = false;
        for (const control of form.elements) control.disabled = false;
        error.textContent = reason?.message || "Could not save. Try again.";
        save.focus();
      }
    };
    return modal;
  }

  function editor({ title, field, onSubmit }) {
    return form({ title, fields: [{ ...field, name: "value" }], onSubmit: values => onSubmit(values.value) });
  }

  function segmented(host, { label, items, value = items[0], onChange }) {
    const name = uid();
    const group = element("div", "cui-segments", { role: "radiogroup", "aria-label": label });
    for (const item of items) {
      const segment = element("label", "cui-segment");
      const input = element("input", "", { type: "radio", name, value: item });
      input.checked = item === value;
      input.onchange = () => { if (input.checked) onChange?.(item); };
      segment.append(input, item);
      group.append(segment);
    }
    host.replaceChildren(group);
    return { destroy() { group.remove(); } };
  }

  // A slider selects a sample in the series, including when several values
  // coincide. SVG is decorative. The slider exposes the exact formatted value.
  function chart(host, { label, points = [], type = "line", format = String, empty = "No data" }) {
    const plot = element("div", "cui-plot");
    const readout = element("div", "cui-readout", { "aria-hidden": true });
    const graphic = (tag, attrs) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    };
    const svg = graphic("svg", { viewBox: "0 0 320 84", preserveAspectRatio: "none", "aria-hidden": true });
    let samples, coords, marker, index;
    function select(i) {
      index = clamp(i, 0, samples.length - 1);
      const { label: name, value } = samples[index];
      const [x, y] = coords[index];
      marker.setAttribute("cx", x);
      marker.setAttribute("cy", y);
      readout.textContent = name + " · " + format(value);
      plot.setAttribute("aria-valuenow", index + 1);
      plot.setAttribute("aria-valuetext", readout.textContent);
    }
    function set(next, kind = type) {
      if (next.some(p => !Number.isFinite(p.value))) throw new RangeError("Expected finite chart values.");
      type = kind;
      samples = next;
      if (!samples.length) {
        const blank = element("div", "cui-empty");
        blank.textContent = empty;
        host.replaceChildren(blank);
        return;
      }
      let low = 0, high = 0;
      for (const { value } of samples) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
      const scale = value => 76 - (value - low) / (high - low || 1) * 68;
      const width = 308 / samples.length;
      const zero = scale(0);
      coords = samples.map(({ value }, i) => [
        type === "bar" || samples.length === 1 ? 6 + width * (i + .5) : 6 + i * 308 / (samples.length - 1),
        scale(value),
      ]);
      svg.replaceChildren(graphic("path", { d: "M0 8H320 M0 42H320 M0 76H320", class: "cui-rules" }),
        graphic("path", { d: "M0 " + zero + "H320", class: "cui-zero" }));
      if (type === "bar") {
        for (const [x, y] of coords) {
          svg.append(graphic("rect", { x: x - width * .4, y: Math.min(y, zero), width: width * .8,
            height: Math.abs(y - zero), rx: Math.min(2, width / 4), fill: "currentColor" }));
        }
      } else {
        const path = "M" + coords.join(" L");
        svg.append(graphic("path", { d: path + " V" + zero + " H" + coords[0][0] + " Z", fill: "currentColor", opacity: .1 }),
          graphic("path", { d: path, stroke: "currentColor", "stroke-width": 2, "stroke-linejoin": "round",
            "vector-effect": "non-scaling-stroke", fill: "none" }));
      }
      marker = graphic("circle", { r: 3.5, fill: "currentColor", stroke: "var(--cui-bg)", "stroke-width": 1 });
      svg.append(marker);
      plot.setAttribute("role", "slider");
      plot.setAttribute("aria-label", label);
      plot.setAttribute("aria-valuemin", 1);
      plot.setAttribute("aria-valuemax", samples.length);
      plot.tabIndex = 0;
      plot.replaceChildren(svg, readout);
      select(samples.length - 1);
      if (plot.parentElement !== host) host.replaceChildren(plot);
    }
    plot.onkeydown = e => {
      const moves = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1,
        ArrowUp: index + 1, Home: 0, End: samples.length - 1 };
      if (!Object.hasOwn(moves, e.key)) return;
      e.preventDefault();
      select(moves[e.key]);
    };
    plot.onpointermove = plot.onpointerdown = e => {
      const bounds = svg.getBoundingClientRect();
      if (!bounds.width) return;
      const fraction = ((e.clientX - bounds.left) * 320 / bounds.width - 6) / 308;
      select(type === "bar" ? Math.floor(fraction * samples.length) : Math.round(fraction * (samples.length - 1)));
    };
    set(points);
    return { set, destroy() { host.replaceChildren(); } };
  }

  function reorder(host, { label, items, name = String, onChange }) {
    const list = element("ol", "cui-reorder", { "aria-label": label });
    const status = element("div", "cui-sr-only", { role: "status" });
    const rows = items.map(item => {
      const text = name(item);
      const row = element("li", "cui-move", { draggable: true });
      const title = element("span", "cui-move-name");
      title.textContent = text;
      row.append(title);
      for (const step of [-1, 1]) {
        const direction = step < 0 ? "up" : "down";
        const action = element("button", "cui-button", { type: "button", "aria-label": "Move " + text + " " + direction });
        action.textContent = step < 0 ? "↑" : "↓";
        action.onclick = () => move(row, rows.indexOf(row) + step, step);
        row.append(action);
      }
      row.onkeydown = e => {
        if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        const step = e.key === "ArrowUp" ? -1 : 1;
        move(row, rows.indexOf(row) + step, step);
      };
      row.ondragstart = e => {
        if (e.target !== row) return;
        dragged = row;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", text);
      };
      row.ondragover = e => {
        if (!dragged || dragged === row) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        row.dataset.drop = rows.indexOf(dragged) < rows.indexOf(row) ? "after" : "before";
      };
      row.ondragleave = e => { if (!row.contains(e.relatedTarget)) delete row.dataset.drop; };
      row.ondrop = e => {
        if (!dragged) return;
        e.preventDefault();
        move(dragged, rows.indexOf(row));
        clear();
      };
      row.ondragend = clear;
      return row;
    });
    let dragged;
    const values = items.slice();
    function clear() {
      dragged = null;
      for (const row of rows) delete row.dataset.drop;
    }
    function render() {
      rows.forEach((row, i) => {
        row.children[1].disabled = i === 0;
        row.children[2].disabled = i === rows.length - 1;
      });
      list.replaceChildren(...rows);
    }
    function move(row, to, step) {
      const from = rows.indexOf(row);
      if (to < 0 || to >= rows.length || to === from) return;
      rows.splice(to, 0, ...rows.splice(from, 1));
      values.splice(to, 0, ...values.splice(from, 1));
      render();
      const [, up, down] = row.children;
      const focusDown = up.disabled || (step === 1 && !down.disabled);
      (focusDown ? down : up).focus();
      status.textContent = name(values[to]) + " moved to position " + (to + 1) + " of " + rows.length;
      onChange?.(values.slice());
    }
    render();
    host.replaceChildren(list, status);
    return { get items() { return values.slice(); }, destroy() { host.replaceChildren(); } };
  }

  function palette({ commands, label = "Commands", shortcut = "k" }) {
    let modal;
    function open() {
      if (document.querySelector("dialog[open]")) return;
      const panel = element("div", "cui-palette");
      const list = element("div", "cui-results", { role: "listbox", id: uid(), "aria-label": label });
      const input = element("input", "cui-input", { role: "combobox", "aria-expanded": true,
        "aria-controls": list.id, "aria-autocomplete": "list", "aria-label": label,
        placeholder: "Type a command…", autocomplete: "off" });
      const empty = element("div", "cui-empty", { role: "status" });
      panel.append(input, list, empty);
      modal = dialog({ title: label, content: panel });
      modal.classList.add("cui-command");
      let results, index;
      function run(i) {
        if (!results[i]) return;
        modal.close();
        results[i].run();
      }
      function highlight(next) {
        if (!results.length) return;
        list.children[index]?.setAttribute("aria-selected", "false");
        index = (next + results.length) % results.length;
        const option = list.children[index];
        option.setAttribute("aria-selected", "true");
        input.setAttribute("aria-activedescendant", option.id);
        option.scrollIntoView({ block: "nearest" });
      }
      input.oninput = () => {
        const words = input.value.trim().toLowerCase().split(/\s+/);
        results = commands.filter(c => words.every(word => (c.label + " " + (c.keywords || "")).toLowerCase().includes(word)));
        list.replaceChildren();
        input.removeAttribute("aria-activedescendant");
        empty.hidden = Boolean(results.length);
        empty.textContent = results.length ? "" : "No matching commands";
        results.forEach((command, i) => {
          const option = element("div", "cui-option", { role: "option", id: uid(), "aria-selected": false });
          option.textContent = command.label;
          if (command.hint) {
            const hint = element("kbd", "cui-hint");
            hint.textContent = command.hint;
            option.append(hint);
          }
          option.onclick = () => run(i);
          list.append(option);
        });
        highlight(0);
      };
      input.onkeydown = e => {
        if (e.isComposing) return;
        if (e.key === "Enter") run(index);
        else if (e.key === "ArrowDown") highlight(index + 1);
        else if (e.key === "ArrowUp") highlight(index - 1);
        else return;
        e.preventDefault();
      };
      input.oninput();
      input.focus();
    }
    function key(e) {
      if (shortcut && !e.defaultPrevented && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey &&
          e.key.toLowerCase() === shortcut.toLowerCase()) {
        e.preventDefault();
        open();
      }
    }
    document.addEventListener("keydown", key);
    return { open, destroy() { document.removeEventListener("keydown", key); modal?.close(); } };
  }

  globalThis.CapillaryUI = Object.freeze({ theme, split, table, grid, tree, dialog, form, editor, segmented, chart, reorder, palette });
})();
