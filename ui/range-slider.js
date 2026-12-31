(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryRangeSlider = function CapillaryRangeSlider(host, options) {
    const { label, name, names, min = 0, max = 100, step = 1, value = [min, max],
      labels = ["Minimum", "Maximum"], format = String, disabled, hint, onChange } = options;
    if (![min, max, max - min, step].every(Number.isFinite) || min >= max || step <= 0) {
      throw new RangeError("Invalid slider limits or step.");
    }
    function check(next) {
      if (!Array.isArray(next) || next.length !== 2 || !Number.isFinite(next[0]) ||
          !Number.isFinite(next[1]) || next[0] > next[1]) {
        throw new RangeError("Expected two ordered, finite values.");
      }
    }
    check(value);
    const doc = host.ownerDocument;
    const id = "cui-range-slider-" + ++sequence;
    const root = doc.createElement("div");
    root.className = "cui-range-slider";
    root.setAttribute("role", "group");
    const title = doc.createElement("span");
    title.id = id + "-label";
    title.textContent = label;
    root.setAttribute("aria-labelledby", title.id);
    const output = doc.createElement("output");
    const track = doc.createElement("div");
    track.className = "cui-range-track";
    root.append(title, output, track);
    if (hint) {
      const help = doc.createElement("div");
      help.className = "cui-hint";
      help.id = id + "-hint";
      help.textContent = hint;
      root.append(help);
    }

    const inputs = [0, 1].map(index => {
      const input = doc.createElement("input");
      input.id = id + "-" + index;
      input.setAttribute("aria-label", labels[index]);
      if (hint) input.setAttribute("aria-describedby", id + "-hint");
      if (names || name) input.name = names ? names[index] : name;
      input.min = min;
      input.max = max;
      input.step = step;
      input.defaultValue = value[index];
      input.type = "range";
      input.disabled = !!disabled;
      output.htmlFor.add(input.id);
      track.append(input);
      return input;
    });
    const [lower, upper] = inputs;
    const read = () => [lower.valueAsNumber, upper.valueAsNumber];
    let previous;
    function render() {
      const [low, high] = previous = read();
      const start = (low - min) / (max - min);
      const end = (high - min) / (max - min);
      track.style.setProperty("--low", start);
      track.style.setProperty("--high", end);
      track.style.setProperty("--mid", (start + end) / 2);
      lower.setAttribute("aria-valuemax", upper.value);
      upper.setAttribute("aria-valuemin", lower.value);
      const first = format(low);
      const last = format(high);
      lower.setAttribute("aria-valuetext", first);
      upper.setAttribute("aria-valuetext", last);
      output.value = first + " – " + last;
    }
    render();
    output.defaultValue = output.value;
    host.replaceChildren(root);
    const events = new AbortController();
    const { signal } = events;
    function update(event) {
      if (lower.valueAsNumber > upper.valueAsNumber) {
        event.target.value = event.target === lower ? upper.value : lower.value;
      }
      if (previous[0] === lower.valueAsNumber && previous[1] === upper.valueAsNumber) return;
      render();
      onChange?.(read());
    }
    track.addEventListener("input", update, { signal });
    track.addEventListener("change", update, { signal });
    // A reset button may yield to microtasks during event dispatch, before
    // the browser has restored the defaults. Wait one task in that case.
    let resetTimer;
    lower.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (signal.aborted) return;
      function sync() {
        if (event.defaultPrevented) return;
        render();
      }
      clearTimeout(resetTimer);
      if (event.eventPhase) resetTimer = setTimeout(sync, 0);
      else sync();
    }), { signal });

    return {
      get value() { return read(); },
      set(next) {
        if (signal.aborted) return;
        check(next);
        [lower.valueAsNumber, upper.valueAsNumber] = next;
        render();
      },
      setDisabled(next) {
        if (!signal.aborted) lower.disabled = upper.disabled = next;
      },
      focus(index = 0) { inputs[index].focus(); },
      destroy() { events.abort(); clearTimeout(resetTimer); root.remove(); },
    };
  };
})();
