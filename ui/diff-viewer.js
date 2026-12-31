(() => {
  "use strict";

  // Retain line terminators so adding a final newline is a visible change.
  function lines(text) {
    if (!text) return [];
    const result = [];
    const normalized = text.replace(/\r\n?/g, "\n");
    for (let start = 0; start < normalized.length;) {
      if (result.length >= 10000) return null;
      const newline = normalized.indexOf("\n", start);
      const end = newline < 0 ? normalized.length : newline + 1;
      result.push(normalized.slice(start, end));
      start = end;
    }
    return result;
  }

  function compare(before, after) {
    if (before.length + after.length > 1000000) return null;
    const a = lines(before), b = lines(after);
    if (!a || !b) return null;
    let start = 0, endA = a.length, endB = b.length;
    while (start < endA && start < endB && a[start] === b[start]) start++;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
    }

    // Bound both memory and work before allocating the longest common
    // subsequence matrix. Intern lines once to keep each comparison cheap.
    const width = endB - start + 1;
    const cells = (endA - start + 1) * width;
    if (cells > 2000000) return null;
    const ids = new Map();
    function intern(line) {
      if (!ids.has(line)) ids.set(line, ids.size);
      return ids.get(line);
    }
    const left = a.slice(start, endA).map(intern), right = b.slice(start, endB).map(intern);
    const lengths = new Uint16Array(cells);
    for (let i = left.length - 1; i >= 0; i--) {
      for (let j = right.length - 1; j >= 0; j--) {
        const k = i * width + j;
        lengths[k] = left[i] === right[j] ? lengths[k + width + 1] + 1 :
          Math.max(lengths[k + width], lengths[k + 1]);
      }
    }
    const runs = [];
    function emit(kind, line) {
      if (runs.at(-1)?.kind !== kind) runs.push({ kind, lines: [] });
      runs.at(-1).lines.push(line);
    }
    for (let i = 0; i < start; i++) emit("same", a[i]);
    let i = 0, j = 0;
    while (i < left.length || j < right.length) {
      const k = i * width + j;
      if (i < left.length && j < right.length && left[i] === right[j]) {
        emit("same", a[start + i++]);
        j++;
      } else if (j === right.length || (i < left.length && lengths[k + width] >= lengths[k + 1])) {
        emit("remove", a[start + i++]);
      } else emit("add", b[start + j++]);
    }
    for (i = endA; i < a.length; i++) emit("same", a[i]);
    return runs;
  }

  globalThis.CapillaryDiffViewer = function CapillaryDiffViewer(host, options) {
    const doc = host.ownerDocument;
    const root = doc.createElement("div"), tools = doc.createElement("div");
    const status = doc.createElement("span"), view = doc.createElement("div");
    root.className = "cui-diff-viewer";
    tools.className = "cui-diff-tools";
    status.setAttribute("role", "status");
    view.className = "cui-diff-view";
    view.tabIndex = 0;
    view.setAttribute("role", "region");
    view.setAttribute("aria-label", options.label);
    function button(name, symbol) {
      const el = doc.createElement("button");
      el.type = "button";
      el.className = "cui-button";
      el.setAttribute("aria-label", name);
      el.title = name;
      el.textContent = symbol;
      return el;
    }
    const previous = button("Previous change", "↑"), next = button("Next change", "↓");
    tools.append(status, previous, next);
    root.append(tools, view);
    let added, removed, limited, current, changes, destroyed = false;
    function update() {
      const counts = "+" + added + "  −" + removed;
      status.textContent = limited ? "Comparison limit reached" : !changes.length ? "No changes" :
        counts + (current < 0 ? "" : "   ·   Change " + (current + 1) + " of " + changes.length);
      previous.disabled = next.disabled = !changes.length;
    }
    function jump(direction) {
      if (!changes.length || destroyed) return;
      changes[current]?.removeAttribute("data-current");
      current = current < 0 && direction < 0 ? changes.length - 1 :
        (current + direction + changes.length) % changes.length;
      const run = changes[current];
      run.dataset.current = "";
      view.scrollTop = run.offsetTop - 44;
      update();
    }
    previous.onclick = () => jump(-1);
    next.onclick = () => jump(1);
    view.onkeydown = event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.key !== "F7") return;
      event.preventDefault();
      jump(event.shiftKey ? -1 : 1);
    };
    function set(before, after) {
      if (destroyed) return;
      const runs = compare(before, after);
      const fragment = doc.createDocumentFragment();
      limited = !runs;
      current = -1;
      changes = [];
      added = removed = 0;
      let oldLine = 1, newLine = 1, inChange = false;
      // One DOM block per run, including long stretches of unchanged text.
      for (const { kind, lines } of runs || []) {
        const run = doc.createElement("div");
        run.dataset.kind = kind;
        if (!inChange && kind !== "same") changes.push(run);
        inChange = kind !== "same";
        const oldNumbers = [], newNumbers = [], marks = [], text = [];
        for (const line of lines) {
          if (kind === "add") added++;
          else oldNumbers.push(oldLine++);
          if (kind === "remove") removed++;
          else newNumbers.push(newLine++);
          marks.push(kind === "add" ? "+" : kind === "remove" ? "−" : " ");
          text.push(line.endsWith("\n") ? line.slice(0, -1) || " " : line + "  ⟵ No final newline");
        }
        for (const part of [oldNumbers, newNumbers, marks, text]) {
          const cell = doc.createElement("span");
          if (part === oldNumbers || part === newNumbers) cell.setAttribute("aria-hidden", "true");
          cell.textContent = part.join("\n");
          run.append(cell);
        }
        fragment.append(run);
      }
      if (!runs?.length) {
        const message = doc.createElement("div");
        message.className = "cui-empty";
        message.textContent = limited ? "Select a smaller section to compare." : "Both files are empty.";
        fragment.append(message);
      }
      view.replaceChildren(fragment);
      view.scrollTop = view.scrollLeft = 0;
      update();
    }
    set(options.before, options.after);
    host.replaceChildren(root);
    return {
      get added() { return added; },
      get removed() { return removed; },
      get limited() { return limited; },
      get changeCount() { return changes.length; },
      set,
      next() { jump(1); },
      previous() { jump(-1); },
      destroy() {
        destroyed = true;
        previous.onclick = next.onclick = view.onkeydown = null;
        changes = [];
        view.replaceChildren();
        root.remove();
      },
    };
  };
})();
