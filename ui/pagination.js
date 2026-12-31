globalThis.CapillaryPagination = function CapillaryPagination(host, options) {
  "use strict";
  const { label = "Pagination", onChange } = options;
  const doc = host.ownerDocument;
  const root = doc.createElement("nav");
  root.className = "cui-pagination";
  root.setAttribute("aria-label", label);
  const pages = doc.createElement("div");
  const status = doc.createElement("span");
  status.dir = "auto";
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");
  function button(name) {
    const item = doc.createElement("button");
    item.type = "button";
    item.setAttribute("aria-label", name);
    return item;
  }
  const previous = button("Previous page");
  const next = button("Next page");
  root.append(previous, pages, status, next);
  let count, page, destroyed = false;

  function render() {
    const focused = doc.activeElement;
    const restore = root.contains(focused);
    previous.disabled = page === 1;
    next.disabled = page === count;
    status.textContent = page + " of " + count;

    // Bound the work even for very large result sets.
    const numbers = new Set([1, count]);
    const start = Math.max(1, Math.min(page - 2, count - 4));
    for (let n = start; n <= Math.min(count, start + 4); n++) numbers.add(n);
    const fragment = doc.createDocumentFragment();
    let last = 0, current;
    for (const n of [...numbers].sort((a, b) => a - b)) {
      if (n > last + 1) {
        const gap = doc.createElement("span");
        gap.setAttribute("aria-hidden", "true");
        gap.textContent = "…";
        fragment.append(gap);
      }
      const item = button("Page " + n);
      item.textContent = String(n);
      if (n === page) {
        current = item;
        item.setAttribute("aria-current", "page");
      }
      fragment.append(item);
      last = n;
    }
    pages.replaceChildren(fragment);
    if (restore && (!root.contains(focused) || focused.disabled)) {
      if (current.offsetWidth) current.focus();
      else (next.disabled ? previous : next).focus();
    }
  }
  function set(total, number) {
    if (destroyed) return false;
    if (!Number.isSafeInteger(total) || total < 1) throw new RangeError("Expected a positive page count.");
    if (!Number.isSafeInteger(number)) throw new RangeError("Expected an integer page number.");
    const old = page;
    count = total;
    page = Math.max(1, Math.min(count, number));
    render();
    if (old !== undefined && old !== page) onChange?.(page);
    return true;
  }
  function select(number) {
    if (destroyed || !Number.isSafeInteger(number) || number < 1 || number > count) return false;
    return number === page || set(count, number);
  }
  root.onclick = event => {
    const item = event.target;
    if (item === previous) select(page - 1);
    else if (item === next) select(page + 1);
    else if (item.matches("button")) select(Number(item.textContent));
  };
  root.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const step = getComputedStyle(root).direction === "rtl" ? -1 : 1;
    const moves = { ArrowLeft: page - step, ArrowRight: page + step, Home: 1, End: count };
    if (!Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    select(moves[event.key]);
  };
  set(options.count, options.page ?? 1);
  host.replaceChildren(root);
  return {
    get page() { return page; },
    get count() { return count; },
    select,
    setCount(total) { set(total, page); },
    destroy() {
      destroyed = true;
      root.onclick = root.onkeydown = null;
      root.remove();
    },
  };
};
