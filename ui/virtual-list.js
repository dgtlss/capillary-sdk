(() => {
  "use strict";
  let sequence = 0;
  const clamp = (n, max) => Math.max(0, Math.min(n, max));

  globalThis.CapillaryVirtualList = function CapillaryVirtualList(host, options) {
    const { label, rowHeight = 32, render = String, onSelect, onActivate, empty = "No items" } = options;
    if (!Number.isInteger(rowHeight) || rowHeight < 24 || rowHeight > 512)
      throw new RangeError("Expected a row height from 24 to 512.");

    const doc = host.ownerDocument;
    const id = "cui-vl-" + ++sequence + "-";
    const view = doc.createElement("div"), body = doc.createElement("div"), blank = doc.createElement("div");
    view.className = "cui-virtual-list cui-view";
    view.tabIndex = 0;
    view.setAttribute("role", "listbox");
    view.setAttribute("aria-label", label);
    body.className = "cui-body";
    body.setAttribute("role", "presentation");
    blank.className = "cui-empty";
    blank.textContent = empty;
    view.append(body, blank);
    const mounted = new Map();
    let read, count, index, destroyed = false;
    let height, limit, range, y = 0, physical = 0;

    function mount(i, before) {
      if (!mounted.has(i)) {
        const option = doc.createElement("div");
        option.id = id + i;
        option.className = "cui-row";
        option.dataset.index = i;
        option.setAttribute("role", "option");
        option.setAttribute("aria-setsize", count);
        option.setAttribute("aria-posinset", i + 1);
        option.style.height = rowHeight + "px";
        const item = read(i);
        option.append(render(item, i));
        mounted.set(i, { option, item });
        body.insertBefore(option, before);
      }
      return mounted.get(i).option;
    }
    function paint() {
      const first = Math.max(0, Math.floor(y / rowHeight) - 4);
      const end = Math.min(count, Math.ceil((y + height) / rowHeight) + 4);
      for (const [i, { option }] of mounted) {
        if ((i < first || i >= end) && i !== index) {
          option.remove();
          mounted.delete(i);
        }
      }
      // Preserve DOM order, including the active descendant outside the window.
      let next = index >= end ? mount(index, null) : null;
      for (let i = end - 1; i >= first; i--) next = mount(i, next);
      if (index >= 0 && index < first) mount(index, next);
      for (const [i, { option }] of mounted) {
        option.setAttribute("aria-selected", i === index);
        option.style.top = (physical + i * rowHeight - y) + "px";
      }
      if (index < 0) view.removeAttribute("aria-activedescendant");
      else view.setAttribute("aria-activedescendant", id + index);
    }
    // Use a bounded native scrollbar. Keep logical offsets exact for keyboard
    // jumps and small wheel deltas even beyond the browser's CSS height limit.
    function position(top) {
      y = clamp(top, limit);
      view.scrollTop = limit ? Math.round(y * range / limit) : 0;
      physical = view.scrollTop;
    }
    function measure() {
      height = Math.max(rowHeight, view.clientHeight);
      limit = Math.max(0, count * rowHeight - height);
      range = Math.max(0, Math.min(8000000, count * rowHeight) - height);
      position(y);
      paint();
    }
    view.onscroll = () => {
      const top = clamp(view.scrollTop, range), delta = top - physical;
      if (!delta) return;
      physical = top;
      if (!top || top === range || Math.abs(delta) > 1024) y = range ? top * limit / range : 0;
      else {
        y = clamp(y + delta, limit);
        if (Math.abs(y * range / limit - top) > Math.min(2048, top, range - top)) position(y);
      }
      paint();
    };
    function reveal(i) {
      const top = i * rowHeight;
      if (top < y) position(top);
      else if (top + rowHeight > y + height) position(top + rowHeight - height);
      paint();
    }
    function select(i) {
      if (destroyed || !Number.isInteger(i) || i < 0 || i >= count) return false;
      const changed = index !== i;
      index = i;
      reveal(i);
      if (changed) onSelect?.(mounted.get(i).item, i);
      return true;
    }
    view.onfocus = () => {
      if (index >= 0 && view.matches(":focus-visible")) reveal(index);
    };
    view.onclick = event => {
      const option = event.target.closest('[role="option"]');
      if (option?.parentElement !== body) return;
      view.focus({ preventScroll: true });
      const i = Number(option.dataset.index);
      if (select(i) && !destroyed && index === i) onActivate?.(mounted.get(i).item, i);
    };
    view.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || index < 0) return;
      const page = Math.floor(height / rowHeight);
      const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: count - 1,
        PageUp: index - page, PageDown: index + page };
      if (Object.hasOwn(moves, event.key)) select(clamp(moves[event.key], count - 1));
      else if (event.key === "Enter" || event.key === " ") onActivate?.(mounted.get(index).item, index);
      else return;
      event.preventDefault();
    };
    function set(source, selected = 0) {
      if (destroyed) return;
      const { items, itemCount = items?.length, getItem } = source;
      if (!Number.isInteger(itemCount) || itemCount < 0 || itemCount > 0xffffffff ||
          (items ? items.length !== itemCount : typeof getItem !== "function"))
        throw new TypeError("Supply items or a nonnegative itemCount and getItem.");
      count = itemCount;
      read = items ? i => items[i] : getItem;
      index = count ? clamp(Number.isInteger(selected) ? selected : 0, count - 1) : -1;
      mounted.clear();
      body.replaceChildren();
      body.style.height = Math.min(8000000, count * rowHeight) + "px";
      blank.hidden = !!count;
      y = Math.max(0, index * rowHeight);
      measure();
    }
    set(options, options.selectedIndex);
    host.replaceChildren(view);
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    measure();
    return {
      get itemCount() { return count; },
      get index() { return index; },
      get selected() { return mounted.get(index)?.item; },
      set, select,
      scrollTo(i) {
        if (!destroyed && Number.isInteger(i) && i >= 0 && i < count) {
          position(i * rowHeight);
          paint();
        }
      },
      destroy() {
        destroyed = true;
        observer.disconnect();
        view.onfocus = view.onclick = view.onkeydown = view.onscroll = null;
        mounted.clear();
        read = undefined;
        body.replaceChildren();
        view.remove();
      },
    };
  };
})();
