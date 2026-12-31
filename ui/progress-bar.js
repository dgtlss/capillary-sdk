globalThis.CapillaryProgressBar = function CapillaryProgressBar(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("div");
  element.className = "cui-progress-bar";
  const caption = doc.createElement("span");
  const percent = doc.createElement("span");
  percent.setAttribute("aria-hidden", "true");
  const track = doc.createElement("div");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  const fill = doc.createElement("div");
  track.append(fill);
  const status = doc.createElement("span");
  status.className = "cui-sr-only";
  status.setAttribute("role", "status");
  element.append(caption, percent, track, status);
  let value, max, milestone;

  function setLabel(label) {
    if (label === caption.textContent) return;
    status.textContent = "";
    caption.textContent = label;
    track.setAttribute("aria-label", label);
  }
  function set(next, total = max) {
    if (!Number.isFinite(total) || total <= 0) throw new RangeError("Expected a positive progress maximum.");
    if (next !== null && (!Number.isFinite(next) || next < 0 || next > total)) {
      throw new RangeError("Expected progress between zero and the maximum, or null.");
    }
    max = total;
    value = next;
    track.setAttribute("aria-valuemax", String(max));
    const ratio = value === null ? null : value / max;
    if (ratio === null) {
      track.removeAttribute("aria-valuenow");
      fill.style.removeProperty("width");
      percent.textContent = "…";
    } else {
      track.setAttribute("aria-valuenow", String(value));
      fill.style.width = ratio * 100 + "%";
      percent.textContent = (value === max ? 100 : Math.min(99, Math.round(ratio * 100))) + "%";
    }

    // Keep the exact value available on the bar, but only announce changes by tenth.
    const step = ratio === null ? null : Math.floor(ratio * 10);
    if (milestone !== undefined && step !== milestone) {
      status.textContent = caption.textContent + " — " + (step === null ? "In progress" : percent.textContent + " reached");
    }
    milestone = step;
  }

  setLabel(options.label ?? "Progress");
  set(options.value ?? null, options.max ?? 100);
  host.replaceChildren(element);
  return {
    element, set, setLabel,
    get value() { return value; },
    get max() { return max; },
    destroy() { element.remove(); },
  };
};
