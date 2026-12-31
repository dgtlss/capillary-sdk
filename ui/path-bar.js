globalThis.CapillaryPathBar = function CapillaryPathBar(host, options) {
  "use strict";
  const { label = "Folder path", root = "Files", path = "", onChange } = options ?? {};
  const bar = document.createElement("nav");
  bar.className = "cui-path-bar";
  bar.setAttribute("aria-label", label);
  const crumbs = document.createElement("div");
  const input = document.createElement("input");
  input.type = "text";
  input.className = "cui-input";
  input.setAttribute("aria-label", label);
  input.placeholder = "Folder/subfolder";
  input.autocomplete = "off";
  input.spellcheck = false;
  function button(text) {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = text;
    return node;
  }
  const edit = button("Edit path");
  const go = button("Go");
  const cancel = button("Cancel");
  edit.className = go.className = cancel.className = "cui-button";
  const error = document.createElement("div");
  error.className = "cui-error";
  error.setAttribute("role", "alert");
  bar.append(crumbs, edit, input, go, cancel, error);
  const events = new AbortController();
  const { signal } = events;
  let value;

  function editing(active) {
    edit.hidden = crumbs.hidden = active;
    input.hidden = go.hidden = cancel.hidden = !active;
    error.textContent = "";
    input.removeAttribute("aria-invalid");
    if (active) {
      input.value = value;
      input.focus();
      input.select();
    }
  }
  function valid(next) {
    return typeof next === "string" && (!next || next.split("/").every(part =>
      part && part !== "." && part !== ".." && !/[\\:\0]/.test(part)));
  }
  function set(next) {
    if (signal.aborted) return;
    if (!valid(next)) throw new TypeError("Expected a relative folder path.");
    const restore = bar.contains(document.activeElement);
    value = next;
    const parts = value ? value.split("/") : [];
    const nodes = [root, ...parts].map((part, index) => {
      const node = button(part);
      node.dataset.index = index;
      if (index === parts.length) node.setAttribute("aria-current", "location");
      return node;
    });
    crumbs.replaceChildren(...nodes);
    editing(false);
    if (restore) crumbs.lastElementChild.focus();
  }
  function change(next) {
    const changed = value !== next;
    set(next);
    if (changed) onChange?.(value);
  }
  function submit() {
    if (!valid(input.value)) {
      input.setAttribute("aria-invalid", "true");
      error.textContent = "Use a relative path such as Notes/Drafts or leave it empty for the root.";
      input.focus();
      return;
    }
    change(input.value);
  }
  function dismiss() { editing(false); edit.focus(); }
  crumbs.addEventListener("click", event => {
    const node = event.target.closest("button");
    if (node?.parentNode === crumbs) change(value.split("/").slice(0, Number(node.dataset.index)).join("/"));
  }, { signal });
  edit.addEventListener("click", () => editing(true), { signal });
  cancel.addEventListener("click", dismiss, { signal });
  go.addEventListener("click", submit, { signal });
  bar.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !input.hidden) dismiss();
    else if (event.key === "Enter" && event.target === input) submit();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal });
  set(path);
  host.replaceChildren(bar);
  return {
    set, get path() { return value; },
    destroy() { events.abort(); bar.remove(); },
  };
};
