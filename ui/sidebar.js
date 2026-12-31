// Two caller-owned panels. The rail remains reachable while the first is collapsed.
globalThis.CapillarySidebar = function CapillarySidebar(host, options) {
  "use strict";
  options ??= {};
  const { label = "Sidebar", reserve = 260, collapsed = false, onToggle } = options;
  const pane = host.firstElementChild;
  const originalId = pane?.id;
  const originalWidth = pane?.style.flexBasis;
  const originalHidden = pane?.hidden;
  const split = CapillaryUI.split(host, { ...options, label, reserve: reserve + 36 });
  const divider = pane.nextElementSibling;
  const rail = document.createElement("div");
  rail.className = "cui-sidebar-rail";
  function button(name, action) {
    const control = document.createElement("button");
    control.type = "button";
    control.title = name;
    control.setAttribute("aria-label", name);
    control.setAttribute("aria-controls", pane.id);
    control.onclick = action;
    rail.append(control);
    return control;
  }
  const toggle = button(label, () => setCollapsed(!pane.hidden));
  const wider = button("Widen " + label, () => split.resize(split.size + 24));
  const narrower = button("Narrow " + label, () => split.resize(split.size - 24));
  wider.textContent = "+";
  narrower.textContent = "−";
  host.prepend(rail);
  host.classList.add("cui-sidebar");
  function render(value) {
    if (value && (pane.contains(document.activeElement) || divider === document.activeElement ||
        rail.contains(document.activeElement))) toggle.focus();
    pane.hidden = divider.hidden = wider.hidden = narrower.hidden = value;
    toggle.setAttribute("aria-expanded", String(!value));
    toggle.title = (value ? "Show " : "Hide ") + label;
  }
  function setCollapsed(value) {
    if (pane.hidden === value) return;
    render(value);
    onToggle?.(value);
  }
  render(collapsed);
  return {
    get collapsed() { return pane.hidden; },
    get size() { return split.size; },
    resize: split.resize,
    toggle: () => setCollapsed(!pane.hidden),
    collapse: () => setCollapsed(true),
    expand: () => setCollapsed(false),
    destroy() {
      rail.remove();
      split.destroy();
      host.classList.remove("cui-sidebar");
      pane.hidden = originalHidden;
      pane.style.flexBasis = originalWidth;
      if (!originalId) pane.removeAttribute("id");
    },
  };
};
