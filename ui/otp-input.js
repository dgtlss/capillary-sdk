(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryOtpInput = function CapillaryOtpInput(host, options = {}) {
    const { label = "Verification code", length = 6, onChange, onComplete } = options;
    if (!Number.isInteger(length) || length < 1 || length > 12) {
      throw new RangeError("Choose a code length from 1 to 12 digits.");
    }
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-label cui-otp-input";
    const caption = doc.createElement("label");
    caption.textContent = label + (options.required ? " (required)" : "");
    const input = doc.createElement("input");
    caption.htmlFor = input.id = "cui-otp-input-" + ++sequence;
    input.className = "cui-input";
    input.name = options.name ?? "";
    input.disabled = !!options.disabled;
    input.required = !!options.required;
    input.inputMode = "numeric";
    input.autocomplete = "one-time-code";
    input.pattern = "[0-9]{" + length + "}";
    input.dir = "ltr";
    input.placeholder = "–".repeat(length);
    const hint = doc.createElement("span");
    hint.id = input.id + "-hint";
    hint.className = "cui-sr-only";
    hint.textContent = "Enter " + length + (length === 1 ? " digit." : " digits.");
    input.setAttribute("aria-describedby", hint.id);
    const slots = doc.createElement("div");
    slots.setAttribute("aria-hidden", "true");
    for (let i = 0; i < length; i++) slots.append(doc.createElement("span"));
    root.style.setProperty("--digits", length);
    root.append(caption, input, slots, hint);

    // One real text field preserves native selection, autofill and paste.
    function digits(text) { return text.replace(/[^0-9]/g, "").slice(0, length); }
    let previous;
    function refresh() {
      previous = input.value;
      Array.from(slots.children).forEach((slot, i) => slot.toggleAttribute("data-filled", i < previous.length));
    }
    input.defaultValue = digits(options.value ?? "");
    refresh();
    host.replaceChildren(root);
    const events = new AbortController();
    const { signal } = events;
    input.addEventListener("input", () => {
      const next = digits(input.value);
      if (next !== input.value) {
        const caret = digits(input.value.slice(0, input.selectionStart)).length;
        input.value = next;
        input.setSelectionRange(caret, caret);
      }
      if (previous === next) return;
      refresh();
      onChange?.(next);
      if (next.length === length && !signal.aborted) onComplete?.(next);
    }, { signal });
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (!signal.aborted && !event.defaultPrevented) refresh();
    }), { signal });
    return {
      element: input,
      get value() { return input.value; },
      get complete() { return input.value.length === length; },
      set(value) { input.value = digits(value); refresh(); },
      setDisabled(next) { input.disabled = next; },
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
