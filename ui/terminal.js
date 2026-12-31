// Experimental line terminal. The host application supplies the transport.
globalThis.CapillaryTerminal = function CapillaryTerminal(host, options) {
  "use strict";
  const { label, capacity = 2000, history = 50, prompt = "›", onSubmit } = options;
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 100000 ||
      !Number.isSafeInteger(history) || history < 0 || history > 1000) {
    throw new RangeError("Invalid terminal limits.");
  }
  const doc = host.ownerDocument;
  const root = doc.createElement("div");
  root.className = "cui-terminal";
  const output = doc.createElement("pre");
  output.tabIndex = 0;
  output.setAttribute("role", "log");
  output.setAttribute("aria-label", label);
  output.setAttribute("aria-live", "off");
  const entry = doc.createElement("label");
  const input = doc.createElement("input");
  input.setAttribute("aria-label", label + " input");
  input.autocomplete = "off";
  input.spellcheck = false;
  input.maxLength = 8192;
  entry.append(prompt, input);
  root.append(output);
  if (onSubmit) root.append(entry);
  host.replaceChildren(root);

  const previous = [];
  let cursor = 0, draft = "", frame = 0, destroyed = false;
  const maxLength = 8192;
  const lines = new Array(capacity);
  let start = 0, count = 0, partial = "";
  function render() {
    frame = 0;
    const follow = output.scrollTop + output.clientHeight >= output.scrollHeight - 4;
    const visible = Array.from({length: count}, (_, i) => lines[(start + i) % capacity]);
    if (partial) visible.push(partial);
    output.textContent = visible.join("\n");
    if (follow) output.scrollTop = output.scrollHeight;
  }
  function write(text) {
    if (destroyed) return;
    const parts = String(text).split("\n");
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      partial += part.slice(0, maxLength - partial.length);
      if (i + 1 === parts.length) break;
      lines[(start + count) % capacity] = partial.replace(/\r$/, "");
      if (count === capacity) start = (start + 1) % capacity;
      else count++;
      partial = "";
    }
    if (!frame) frame = requestAnimationFrame(render);
  }
  function clear() {
    if (destroyed) return;
    start = count = 0;
    lines.fill(undefined);
    partial = output.textContent = "";
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function keydown(event) {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      const command = input.value;
      input.value = draft = "";
      if (command && previous.at(-1) !== command) previous.push(command);
      if (previous.length > history) previous.shift();
      cursor = previous.length;
      write(prompt + " " + command + "\n");
      onSubmit(command, write);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      if (cursor === previous.length) draft = input.value;
      cursor = Math.max(0, Math.min(previous.length, cursor + (event.key === "ArrowUp" ? -1 : 1)));
      input.value = previous[cursor] ?? draft;
    } else if (event.ctrlKey && event.key.toLowerCase() === "l") {
      event.preventDefault();
      clear();
    }
  }
  if (onSubmit) input.addEventListener("keydown", keydown);
  if (options.text) write(options.text);
  return {
    write, clear,
    focus() { (onSubmit ? input : output).focus(); },
    destroy() {
      clear();
      destroyed = true;
      input.removeEventListener("keydown", keydown);
      previous.length = 0;
      root.remove();
    },
  };
};
