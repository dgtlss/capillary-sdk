// Only browser File objects cross this boundary. Native drop activations belong to Blood.
globalThis.CapillaryDropzone = function CapillaryDropzone(host, options) {
  "use strict";
  const { multiple = true, label = multiple ? "Drop files here" : "Drop a file here",
    accept = "", maxBytes, onChange, onReject } = options ?? {};
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
    throw new RangeError("Expected a non-negative file size in bytes.");
  }
  const patterns = accept.toLowerCase().split(",").map(type => type.trim()).filter(Boolean);
  const root = document.createElement("div");
  root.className = "cui-dropzone";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const title = document.createElement("strong");
  title.textContent = label;
  const hint = document.createElement("span");
  const limit = maxBytes && maxBytes % 1048576 === 0 ? maxBytes / 1048576 + " MiB" :
    maxBytes != null ? maxBytes.toLocaleString() + " bytes" : "";
  hint.textContent = [patterns.join(", "), limit && limit + " per file"].filter(Boolean).join(" · ");
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = multiple;
  input.accept = accept;
  input.hidden = true;
  const actions = document.createElement("div");
  const browse = document.createElement("button");
  browse.type = "button";
  browse.className = "cui-button";
  browse.textContent = multiple ? "Choose files" : "Choose file";
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "cui-button";
  clear.textContent = "Clear";
  clear.hidden = true;
  actions.append(browse, clear);
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const error = document.createElement("div");
  error.className = "cui-error";
  error.setAttribute("role", "alert");
  root.append(title, hint, input, actions, status, error);
  const events = new AbortController();
  const { signal } = events;
  let files = [];

  function reject(reason) {
    error.textContent = reason;
    onReject?.(reason);
  }
  function select(next) {
    if (signal.aborted) return;
    if (!multiple && next.length > 1) return reject("Choose just one file.");
    for (const file of next) {
      if (maxBytes !== undefined && file.size > maxBytes) return reject(file.name + " exceeds the size limit.");
      const type = file.type.toLowerCase();
      if (patterns.length && !patterns.some(pattern =>
        pattern.startsWith(".") ? file.name.toLowerCase().endsWith(pattern) :
        pattern.endsWith("/*") ? type.startsWith(pattern.slice(0, -1)) : type === pattern)) {
        return reject("Unsupported file type for " + file.name + ".");
      }
    }
    error.textContent = "";
    if (!next.length && !files.length) return;
    files = next;
    if (!files.length && document.activeElement === clear) browse.focus();
    clear.hidden = !files.length;
    status.textContent = files.length > 3 ? files.length + " files selected" : files.map(f => f.name).join(", ");
    onChange?.(files.slice());
  }
  browse.addEventListener("click", () => input.click(), { signal });
  clear.addEventListener("click", () => select([]), { signal });
  input.addEventListener("change", () => {
    const next = Array.from(input.files);
    input.value = "";
    if (next.length) select(next);
  }, { signal });
  root.addEventListener("dragover", event => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    root.classList.add("cui-dropzone-active");
  }, { signal });
  root.addEventListener("dragleave", event => {
    if (!root.contains(event.relatedTarget)) root.classList.remove("cui-dropzone-active");
  }, { signal });
  root.addEventListener("drop", event => {
    root.classList.remove("cui-dropzone-active");
    const data = event.dataTransfer;
    if (!data?.types.includes("Files")) return;
    event.preventDefault();
    if (!data.files.length || Array.from(data.items).some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
      return reject("Choose individual files.");
    }
    select(Array.from(data.files));
  }, { signal });
  host.replaceChildren(root);
  return {
    get files() { return files.slice(); },
    clear() { select([]); },
    destroy() { events.abort(); files = []; root.remove(); },
  };
};
