(() => {
  "use strict";
  let sequence = 0;

  globalThis.CapillaryInputMask = function CapillaryInputMask(host, options = {}) {
    const { mask = "(###) ###-####", label = "Phone number", onChange } = options;
    const tokens = { "#": /[0-9]/, A: /[A-Za-z]/, "*": /[A-Za-z0-9]/ };
    const pattern = Array.from(mask);
    const size = pattern.filter(char => tokens[char]).length;
    if (!size) throw new RangeError("A mask needs at least one #, A or * slot.");
    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-label cui-input-mask";
    const caption = doc.createElement("label");
    caption.textContent = label + (options.required ? " (required)" : "");
    const input = doc.createElement("input");
    caption.htmlFor = input.id = "cui-input-mask-" + ++sequence;
    input.className = "cui-input";
    input.inputMode = /[A*]/.test(mask) ? "text" : "numeric";
    input.placeholder = options.placeholder ?? mask;
    input.name = options.name ?? "";
    input.required = !!options.required;
    input.disabled = !!options.disabled;
    input.autocomplete = options.autocomplete ?? "off";
    input.spellcheck = false;
    const hint = doc.createElement("span");
    hint.className = "cui-sr-only";
    hint.id = input.id + "-hint";
    hint.textContent = "Format " + input.placeholder;
    input.setAttribute("aria-describedby", hint.id);
    root.append(caption, input, hint);

    // Keep literal punctuation pending until the next slot is filled.
    function format(text) {
      let value = "", raw = "", pending = "", cursor = 0;
      const positions = [];
      for (const char of pattern) {
        const token = tokens[char];
        if (!token) {
          pending += char;
          continue;
        }
        if (pending && text.startsWith(pending, cursor)) cursor += pending.length;
        while (cursor < text.length && !token.test(text[cursor])) cursor++;
        if (cursor === text.length) break;
        value += pending;
        pending = "";
        positions.push(value.length);
        raw += text[cursor];
        value += text[cursor++];
      }
      if (raw.length === size) value += pending;
      return { value, raw, positions };
    }
    let current = format(options.value ?? "");
    input.defaultValue = current.value;
    function sync(next) {
      current = next;
      if (input.value !== next.value) input.value = next.value;
      input.setCustomValidity(next.value && next.raw.length < size ? "Complete the field using " + input.placeholder + "." : "");
    }
    sync(current);
    host.replaceChildren(root);
    const events = new AbortController();
    const { signal } = events;
    function edit(event) {
      if (event.isComposing) return;
      const previous = current;
      const caret = input.selectionStart;
      let before = format(input.value.slice(0, caret)).raw.length;
      let next = format(input.value);
      // Deleting punctuation alone should also delete the adjacent slot.
      if (next.value === previous.value && input.value.length < previous.value.length &&
          ["deleteContentBackward", "deleteContentForward"].includes(event.inputType)) {
        const index = before - (event.inputType === "deleteContentBackward" ? 1 : 0);
        if (index >= 0 && index < previous.raw.length) {
          next = format(previous.raw.slice(0, index) + previous.raw.slice(index + 1));
          before = index;
        }
      }
      sync(next);
      const offset = before >= next.raw.length ? next.value.length : before ? next.positions[before - 1] + 1 : 0;
      input.setSelectionRange(offset, offset);
      if (previous.value !== next.value) onChange?.(next.value, next.raw);
    }
    input.addEventListener("input", edit, { signal });
    input.addEventListener("compositionend", edit, { signal });
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (!signal.aborted && !event.defaultPrevented) sync(format(input.value));
    }), { signal });
    return {
      element: input,
      get value() { return input.value; },
      get raw() { return current.raw; },
      get complete() { return current.raw.length === size; },
      set(value) { sync(format(value)); },
      setDisabled(next) { input.disabled = next; },
      focus() { input.focus(); },
      destroy() { events.abort(); root.remove(); },
    };
  };
})();
