(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryPasswordInput = function CapillaryPasswordInput(host, options = {}) {
    const { label = "Password", value = "", strength = true, onChange } = options;
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-label cui-password-input";
    const caption = doc.createElement("label");
    caption.textContent = label + (options.required ? " (required)" : "");
    const field = doc.createElement("div");
    const input = doc.createElement("input");
    caption.htmlFor = input.id = "cui-password-input-" + ++sequence;
    input.className = "cui-input";
    input.type = "password";
    input.autocomplete = options.autocomplete ?? "new-password";
    input.spellcheck = false;
    input.autocapitalize = "off";
    for (const key of ["name", "placeholder", "required", "minLength", "maxLength"]) {
      if (options[key] !== undefined) input[key] = options[key];
    }
    input.defaultValue = value;
    const toggle = doc.createElement("button");
    toggle.type = "button";
    toggle.className = "cui-button";
    toggle.setAttribute("aria-controls", input.id);
    field.append(input, toggle);
    root.append(caption, field);

    const status = doc.createElement("span");
    status.setAttribute("role", "status");
    const bars = doc.createElement("span");
    bars.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 4; i++) bars.append(doc.createElement("span"));
    const description = doc.createElement("span");
    status.append(bars, description);
    if (strength) root.append(status);

    function estimate() {
      const text = input.value;
      if (!text) return 0;
      // A rough hint for composing a password, independent of validation.
      const distinct = new Set(text).size;
      if (text.length < 8 || distinct < 5) return 1;
      if (text.length < 12 || distinct < 7) return 2;
      return text.length >= 16 && distinct >= 10 ? 4 : 3;
    }
    function refresh() {
      if (!strength) return;
      const score = estimate();
      Array.from(bars.children).forEach((bar, i) => bar.toggleAttribute("data-filled", i < score));
      const text = ["Password strength", "Weak", "Fair", "Good", "Strong"][score];
      if (description.textContent !== text) description.textContent = text;
    }
    function reveal(visible) {
      input.type = visible ? "text" : "password";
      toggle.textContent = visible ? "Hide" : "Show";
      toggle.setAttribute("aria-label", toggle.textContent + " password");
    }
    function setDisabled(next) {
      input.disabled = toggle.disabled = next;
      if (next) reveal(false);
    }
    reveal(false);
    refresh();
    setDisabled(!!options.disabled);
    host.replaceChildren(root);
    const events = new AbortController();
    const { signal } = events;
    toggle.addEventListener("click", () => reveal(input.type === "password"), { signal });
    input.addEventListener("input", () => {
      refresh();
      onChange?.(input.value);
    }, { signal });
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (signal.aborted || event.defaultPrevented) return;
      reveal(false);
      refresh();
    }), { signal });
    return {
      element: input,
      get value() { return input.value; },
      get visible() { return input.type === "text"; },
      get strength() { return estimate(); },
      set(next) { input.value = next; refresh(); },
      setDisabled,
      focus() { input.focus(); },
      destroy() { events.abort(); reveal(false); root.remove(); },
    };
  };
})();
