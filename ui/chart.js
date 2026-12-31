// Batch samples by animation frame. The ring stays bounded even in a hidden window.
globalThis.CapillaryChart = function CapillaryChart(host, options) {
  "use strict";
  const { label, capacity = 120, format = String, points = [] } = options;
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Expected a positive chart capacity.");
  let type = options.type || "line";
  let ring = [], head = 0, frame = null, paused = true, destroyed = false;
  const header = document.createElement("div");
  header.className = "cui-stream-head";
  const name = document.createElement("strong");
  name.textContent = label;
  const value = document.createElement("span");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cui-button";
  const plot = document.createElement("div");
  plot.className = "cui-stream-plot";
  header.append(name, value, button);
  const chart = CapillaryUI.chart(plot, { ...options, points: [] });

  function check(point) {
    if (!Number.isFinite(point.value)) throw new RangeError("Expected finite chart values.");
  }
  function paint() {
    frame = null;
    if (paused || destroyed) return;
    const series = ring.slice(head).concat(ring.slice(0, head));
    chart.set(series, type);
    value.textContent = series.length ? format(series[series.length - 1].value) : "";
  }
  function flush() {
    if (frame !== null) cancelAnimationFrame(frame);
    paint();
  }
  function set(next, kind = type) {
    if (kind !== "line" && kind !== "bar") throw new RangeError("Expected line or bar.");
    const samples = next.slice(-capacity);
    samples.forEach(check);
    ring = samples;
    head = 0;
    type = kind;
    flush();
  }
  function append(point) {
    if (destroyed) return;
    check(point);
    if (ring.length < capacity) ring.push(point);
    else {
      ring[head] = point;
      head = (head + 1) % capacity;
    }
    if (!paused && frame === null) frame = requestAnimationFrame(paint);
  }
  function pause(stop) {
    paused = stop;
    button.textContent = stop ? "Resume" : "Pause";
    button.setAttribute("aria-label", button.textContent + " " + label);
    flush();
  }
  button.onclick = () => pause(!paused);
  set(points);
  pause(false);
  host.classList.add("cui-stream");
  host.replaceChildren(header, plot);
  return {
    append, set, pause: () => pause(true), resume: () => pause(false),
    get paused() { return paused; },
    destroy() {
      destroyed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      ring = [];
      chart.destroy();
      host.replaceChildren();
      host.classList.remove("cui-stream");
    },
  };
};
