(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryResizablePanels = function CapillaryResizablePanels(host, options) {
    const { label, first, second, orientation = "horizontal", height = 200,
      size = 40, min = 15, max = 85, onResize } = options;
    if (!["horizontal", "vertical"].includes(orientation)) throw new RangeError("Invalid panel orientation.");
    if (![size, min, max, height].every(Number.isFinite) || min < 0 || min >= max || max > 100 || height <= 0) {
      throw new RangeError("Expected percentage limits between 0 and 100 and a positive height.");
    }
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-resizable-panels";
    root.style.height = height + "px";
    function pane(content) {
      const node = doc.createElement("div");
      node.className = "cui-resizable-pane";
      node.tabIndex = 0;
      const body = doc.createElement("div");
      body.className = "cui-resizable-content";
      if (content != null) body.append(content);
      node.append(body);
      return node;
    }
    const start = pane(first);
    const end = pane(second);
    start.id = "cui-resizable-" + ++sequence;
    const stacked = orientation === "vertical";
    const handle = doc.createElement("div");
    handle.className = "cui-resizable-handle";
    handle.tabIndex = 0;
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-label", label);
    handle.setAttribute("aria-controls", start.id);
    handle.setAttribute("aria-orientation", stacked ? "horizontal" : "vertical");
    handle.setAttribute("aria-valuemin", String(min));
    handle.setAttribute("aria-valuemax", String(max));
    root.append(start, handle, end);

    const events = new AbortController();
    const { signal } = events;
    let current, drag;
    function resize(next) {
      if (signal.aborted) return;
      if (!Number.isFinite(next)) throw new RangeError("Expected a finite panel size.");
      const value = Math.max(min, Math.min(max, next));
      if (current === value) return;
      const initial = current === undefined;
      current = value;
      // Fractional tracks divide the space left after subtracting the handle.
      root.style[stacked ? "gridTemplateRows" : "gridTemplateColumns"] =
        "minmax(0, " + current + "fr) 24px minmax(0, " + (100 - current) + "fr)";
      // A zero-sized track must not leave invisible controls in the tab order.
      if ((current === 0 && start.matches(":focus-within")) ||
          (current === 100 && end.matches(":focus-within"))) handle.focus();
      start.inert = current === 0;
      end.inert = current === 100;
      handle.setAttribute("aria-valuenow", String(current));
      handle.setAttribute("aria-valuetext", current + "%");
      if (!initial) onResize?.(current);
    }
    resize(size);
    host.replaceChildren(root);

    const direction = () => !stacked && getComputedStyle(root).direction === "rtl" ? -1 : 1;
    const coordinate = event => stacked ? event.clientY : event.clientX;
    handle.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const step = direction() * (event.shiftKey ? 10 : 1);
      const moves = { Home: min, End: max, Enter: size,
        [stacked ? "ArrowUp" : "ArrowLeft"]: current - step,
        [stacked ? "ArrowDown" : "ArrowRight"]: current + step };
      if (!Object.hasOwn(moves, event.key)) return;
      event.preventDefault();
      resize(moves[event.key]);
    }, { signal });
    handle.addEventListener("dblclick", () => resize(size), { signal });
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      const extent = stacked ? "height" : "width";
      const space = start.getBoundingClientRect()[extent] + end.getBoundingClientRect()[extent];
      if (space <= 0) return;
      handle.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, origin: coordinate(event), size: current, scale: direction() * 100 / space };
    }, { signal });
    handle.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      const delta = (coordinate(event) - drag.origin) * drag.scale;
      resize(Math.round((drag.size + delta) * 10) / 10);
    }, { signal });
    handle.addEventListener("lostpointercapture", () => { drag = null; }, { signal });
    return {
      element: root, first: start, second: end, resize,
      get size() { return current; },
      reset() { resize(size); },
      focus() { handle.focus(); },
      destroy() {
        events.abort();
        if (drag && handle.hasPointerCapture(drag.id)) handle.releasePointerCapture(drag.id);
        drag = null;
        root.remove();
      },
    };
  };
})();
