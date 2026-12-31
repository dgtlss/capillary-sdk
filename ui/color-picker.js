(() => {
  "use strict";
  let sequence = 0;
  const validHex = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  function normalize(value) {
    if (!validHex(value)) throw new TypeError("Expected a color in #rrggbb format.");
    return value.toLowerCase();
  }

  globalThis.CapillaryColorPicker = function CapillaryColorPicker(host, options) {
    const { label, presets = [], onChange } = options;
    let value = normalize(options.value);
    const events = new AbortController();
    const { signal } = events;
    function element(tag, className, text = "") {
      const node = host.ownerDocument.createElement(tag);
      node.className = className;
      node.textContent = text;
      return node;
    }

    const root = element("div", "cui-color-picker");
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", label);
    const row = element("div", "cui-color-row");
    const color = element("input", "cui-input");
    color.type = "color";
    color.setAttribute("aria-label", "Choose color");
    const hex = element("input", "cui-input");
    hex.type = "text";
    hex.setAttribute("aria-label", "Hex");
    hex.required = true;
    hex.pattern = "#[a-fA-F0-9]{6}";
    hex.spellcheck = false;
    hex.autocomplete = "off";
    hex.dir = "ltr";
    row.append(color, hex);

    const rgb = element("div", "cui-color-rgb");
    const channels = ["Red", "Green", "Blue"].map(name => {
      const caption = element("label", "cui-label", name);
      const input = element("input", "cui-input");
      input.type = "number";
      input.min = 0;
      input.max = 255;
      input.step = 1;
      input.required = true;
      caption.append(input);
      rgb.append(caption);
      return input;
    });
    const error = element("div", "cui-error");
    error.id = "cui-color-error-" + ++sequence;
    error.setAttribute("role", "alert");
    root.append(element("strong", "", label), row, rgb, error);

    const swatches = element("div", "cui-color-presets");
    for (const preset of new Set(presets.map(normalize))) {
      const button = element("button", "cui-color-swatch");
      button.type = "button";
      button.title = preset;
      button.setAttribute("aria-label", preset);
      button.style.backgroundColor = preset;
      button.addEventListener("click", () => update(preset), { signal });
      swatches.append(button);
    }
    if (swatches.childElementCount) root.append(swatches);

    // Keep the active editor's caret and any partial number intact until change.
    let invalid;
    function render(source) {
      if (invalid) {
        invalid.removeAttribute("aria-invalid");
        invalid.removeAttribute("aria-describedby");
        invalid = null;
        error.textContent = "";
      }
      if (source !== color) color.value = value;
      if (source !== hex) hex.value = value;
      channels.forEach((input, i) => {
        if (source !== input) input.value = parseInt(value.slice(1 + i * 2, 3 + i * 2), 16);
      });
      for (const button of swatches.children) button.setAttribute("aria-pressed", String(button.title === value));
    }
    function update(next, source) {
      const changed = next !== value;
      value = next;
      render(source);
      if (changed) onChange?.(value);
    }
    function edit(event) {
      const input = event.target;
      const source = event.type === "input" ? input : null;
      if (input === color) return update(color.value, source);
      if (input === hex && validHex(hex.value)) return update(hex.value.toLowerCase(), source);
      const index = channels.indexOf(input);
      if (index >= 0 && input.validity.valid && Number.isInteger(input.valueAsNumber)) {
        const offset = 1 + 2 * index;
        const byte = input.valueAsNumber.toString(16).padStart(2, "0");
        return update(value.slice(0, offset) + byte + value.slice(offset + 2), source);
      }
      if (input === invalid) return;
      if (invalid) render(input);
      invalid = input;
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", error.id);
      error.textContent = input === hex ? "Use six hex digits, e.g. #1a2b3c." : "Enter a whole number from 0 to 255.";
    }
    for (const input of [color, hex, ...channels]) {
      input.addEventListener("input", edit, { signal });
      input.addEventListener("change", edit, { signal });
    }
    root.addEventListener("keydown", event => {
      if (!event.isComposing && event.key === "Escape" && event.target === invalid) {
        event.preventDefault();
        event.stopPropagation();
        render();
      }
    }, { signal });

    render();
    host.replaceChildren(root);
    return {
      get value() { return value; },
      set(hex) {
        if (signal.aborted) return;
        value = normalize(hex);
        render();
      },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
