globalThis.CapillaryFilePicker = function CapillaryFilePicker(host, options) {
  "use strict";
  const { dialog = globalThis.capillary?.dialog, mode = dialog ? "text" : "browser",
    label = mode === "import" ? "Import file" : mode === "text" ? "Open text file" : "Choose file",
    accept = "", onChange, onError } = options ?? {};
  if (!["browser", "text", "import"].includes(mode)) throw new RangeError("Unknown file picker mode.");
  const root = document.createElement("div");
  root.className = "cui-file-picker";
  const choose = document.createElement("button");
  choose.type = "button";
  choose.className = "cui-button";
  choose.textContent = label;
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "cui-button";
  clear.textContent = "Clear";
  const error = document.createElement("div");
  error.className = "cui-error";
  error.setAttribute("role", "alert");
  root.append(choose, status, clear, error);
  const events = new AbortController();
  const { signal } = events;
  let value = null, busy = false, input;

  function display() {
    choose.setAttribute("aria-disabled", String(busy));
    clear.hidden = !value || mode === "import";
    clear.disabled = busy;
    status.textContent = busy ? "Opening…" : !value ? (mode === "import" ? "No file imported" : "No file selected")
      : mode === "import" ? "Sent to app" : value.name;
  }

  function change(next) {
    if (signal.aborted || busy || next === value) return;
    if (!next && document.activeElement === clear) choose.focus();
    error.textContent = "";
    value = next;
    display();
    onChange?.(value);
  }

  async function open() {
    if (signal.aborted || busy) return;
    error.textContent = "";
    if (input) return input.click();
    busy = true;
    display();
    let result;
    try {
      if (mode === "import") {
        if (!dialog?.importFile) throw new Error("File import is unavailable.");
        if (await dialog.importFile()) result = { mode };
      } else {
        if (!dialog?.openText) throw new Error("The text dialog is unavailable.");
        const file = await dialog.openText();
        if (file) result = { mode, name: file.name, text: file.text };
      }
    } catch (reason) {
      if (signal.aborted) return;
      error.textContent = reason?.message || "Could not open the file.";
      onError?.(reason);
    } finally {
      busy = false;
      if (!signal.aborted) display();
    }
    if (result) change(result);
  }

  if (mode === "browser") {
    input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.hidden = true;
    input.addEventListener("change", () => {
      const file = input.files[0];
      input.value = "";
      if (file) change({ mode, name: file.name, file });
    }, { signal });
    root.append(input);
  }
  choose.addEventListener("click", open, { signal });
  clear.addEventListener("click", () => change(null), { signal });
  display();
  host.replaceChildren(root);
  return {
    open, clear() { change(null); },
    get value() { return value; },
    get busy() { return busy; },
    destroy() {
      events.abort();
      value = null;
      root.remove();
    },
  };
};
