// Native text input owns selection, IME, clipboard, accessibility and undo.
// The visual layers only decorate its visible, unwrapped lines.
(() => {
  "use strict";

  let sequence = 0;
  const languages = {
    javascript: "JavaScript", typescript: "TypeScript", json: "JSON",
    blood: "Blood", python: "Python", text: "Plain text",
  };
  const js = "as async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while yield";
  const keywords = {
    javascript: js,
    typescript: js + " abstract any boolean declare enum implements interface keyof namespace never number private protected public readonly satisfies string type unknown",
    blood: "as async await break const continue defer else enum fn for if impl import in let match mod mut namespace priv pub return self struct trait type use while",
    python: "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield",
    json: "", text: "",
  };

  function lexer(language) {
    const words = new Set(keywords[language].split(" "));
    const python = language === "python";
    const token = python
      ? /#.*|"""|'''|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|\b(?:0[xX][\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|[a-zA-Z_]\w*/g
      : /\/\/.*|\/\*|`|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|\b(?:0[xX][\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|[a-zA-Z_$][\w$]*/g;
    return function scan(line, state, emit) {
      if (language === "text") return "";
      token.lastIndex = 0;
      while (token.lastIndex < line.length) {
        let start = token.lastIndex;
        if (!state) {
          const match = token.exec(line);
          if (!match) break;
          const word = match[0];
          start = match.index;
          if (word === "/*") state = "*/";
          else if (word === "`" || word === '"""' || word === "'''") state = word;
          else {
            let kind;
            if (word.startsWith("//") || word.startsWith("#")) kind = "comment";
            else if (/^["']/.test(word)) kind = "string";
            else if (/^\d|^(?:true|false|null|undefined|True|False|None)$/.test(word)) kind = "literal";
            else if (words.has(word)) kind = "keyword";
            else if (line[token.lastIndex] === "(") kind = "call";
            else if (/^[A-Z]/.test(word)) kind = "type";
            if (kind) emit?.(start, token.lastIndex, kind);
            continue;
          }
        }
        const end = line.indexOf(state, token.lastIndex);
        token.lastIndex = end < 0 ? line.length : end + state.length;
        emit?.(start, token.lastIndex, state === "*/" ? "comment" : "string");
        if (end >= 0) state = "";
      }
      return state;
    };
  }

  // Index of the last offset at or before a position.
  function locate(offsets, position) {
    let low = 0, high = offsets.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (offsets[mid] > position) high = mid;
      else low = mid + 1;
    }
    return low - 1;
  }

  globalThis.CapillaryCodeEditor = function (host, {
    label = "Source", language = "javascript", value = "", minimap = true, readOnly = false, onChange,
  } = {}) {
    if (!Object.hasOwn(languages, language)) throw new RangeError("Unsupported editor language.");
    const scan = lexer(language), id = "cui-ce-" + ++sequence;
    const doc = host.ownerDocument;
    function node(name, tag = "div", text = "") {
      const el = doc.createElement(tag);
      el.className = "cui-ce-" + name;
      el.textContent = text;
      return el;
    }
    function button(name, title) {
      const el = node(name, "button");
      el.type = "button";
      el.title = title;
      el.setAttribute("aria-label", title);
      return el;
    }
    const root = doc.createElement("div");
    root.className = "cui-code-editor";
    const toolbar = node("toolbar"), search = node("search", "input"), result = node("result");
    search.classList.add("cui-input");
    search.type = "search";
    search.placeholder = "Find in source";
    search.setAttribute("aria-label", "Find in " + label);
    search.setAttribute("aria-keyshortcuts", "Control+f Meta+f");
    result.setAttribute("role", "status");
    const prev = button("prev", "Previous match"), next = button("next", "Next match");
    toolbar.append(search, result, prev, next);

    const work = node("work"), gutter = node("gutter"), pane = node("pane");
    const ink = node("ink"), input = node("input", "textarea");
    input.id = id;
    input.wrap = "off";
    input.spellcheck = false;
    input.autocapitalize = "off";
    input.autocomplete = "off";
    input.setAttribute("autocorrect", "off");
    input.setAttribute("aria-label", label);
    input.readOnly = readOnly;
    input.value = value;
    input.setSelectionRange(0, 0);
    gutter.setAttribute("aria-hidden", "true");
    ink.setAttribute("aria-hidden", "true");
    pane.append(ink, input);
    work.append(gutter, pane);
    const map = node("map"), canvas = node("canvas", "canvas"), thumb = node("thumb");
    if (minimap) {
      map.tabIndex = 0;
      map.setAttribute("role", "scrollbar");
      map.setAttribute("aria-label", label + " minimap");
      map.setAttribute("aria-controls", id);
      map.setAttribute("aria-orientation", "vertical");
      map.setAttribute("aria-valuemin", "0");
      map.append(canvas, thumb);
      work.append(map);
    }
    const footer = node("footer"), cursor = node("cursor");
    footer.append(node("language", "span", languages[language] + (readOnly ? " · Read only" : "")), cursor);
    root.append(toolbar, work, footer);
    host.replaceChildren(root);

    const lineHeight = 21, inset = 10;
    work.style.setProperty("--cui-ce-line", lineHeight + "px");
    work.style.setProperty("--cui-ce-inset", inset + "px");
    let lines, starts, states, currentLine = -1, matches = [], current = -1;
    let frame = 0, paintedStart = -1, paintedEnd = -1, mapScale = 1;

    function indexLines() {
      lines = input.value.split("\n");
      starts = [0];
      states = [""];
      for (let i = 1; i < lines.length; i++) starts.push(starts[i - 1] + lines[i - 1].length + 1);
      gutter.style.width = (String(lines.length).length + 3) + "ch";
      paintedStart = -1;
      currentLine = -1;
    }
    function lineTokens(i, emit) {
      // Only scan as far as needed to carry block comments across a jump.
      while (states.length <= i) {
        const j = states.length - 1;
        states.push(scan(lines[j], states[j]));
      }
      states[i + 1] = scan(lines[i], states[i], emit);
    }
    function decorate(i) {
      const el = node("line"), line = lines[i];
      let position = 0, hit = locate(matches, starts[i] - 1) + 1;
      function write(end, kind) {
        if (position >= end) return;
        const span = kind ? node(kind, "span") : el;
        if (kind) el.append(span);
        while (position < end) {
          const from = matches[hit] - starts[i];
          if (hit >= matches.length || from >= end) {
            span.append(line.slice(position, end));
            position = end;
          } else {
            if (from > position) span.append(line.slice(position, from));
            const stop = from + search.value.length;
            span.append(node(hit === current ? "hit" : "match", "mark",
              line.slice(Math.max(position, from), Math.min(stop, end))));
            position = Math.min(stop, end);
            if (stop <= end) hit++;
          }
        }
      }
      lineTokens(i, (start, end, kind) => { write(start); write(end, kind); });
      write(line.length);
      return el;
    }

    function drawMap() {
      if (!minimap || !map.clientWidth) return;
      const w = map.clientWidth, h = map.clientHeight;
      const ratio = doc.defaultView.devicePixelRatio || 1;
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      const ctx = canvas.getContext("2d");
      ctx.scale(ratio, ratio);
      mapScale = Math.min(3, h / lines.length);
      const step = Math.max(1, Math.floor(1 / mapScale));
      const style = getComputedStyle(root);
      ctx.fillStyle = style.getPropertyValue("--cui-muted");
      ctx.globalAlpha = 0.65;
      for (let i = 0; i < lines.length; i += step) {
        const sample = lines[i].slice(0, w).replace(/\t/g, "  ");
        for (const word of sample.matchAll(/\S+/g)) {
          ctx.fillRect(5 + word.index, Math.floor(i * mapScale), word[0].length, mapScale >= 3 ? 2 : 1);
        }
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = style.getPropertyValue("--cui-accent");
      let marker = -1;
      for (const offset of matches) {
        const y = Math.floor(locate(starts, offset) * mapScale);
        if (marker !== y) ctx.fillRect(w - 5, y, 5, 2);
        marker = y;
      }
    }
    function render() {
      const top = input.scrollTop, left = input.scrollLeft;
      const first = Math.max(0, Math.floor(top / lineHeight) - 2);
      const last = Math.min(lines.length, Math.ceil((top + input.clientHeight) / lineHeight) + 2);
      if (first !== paintedStart || last !== paintedEnd) {
        paintedStart = first;
        paintedEnd = last;
        ink.replaceChildren();
        gutter.replaceChildren();
        for (let i = first; i < last; i++) {
          ink.append(decorate(i));
          gutter.append(node(i === currentLine ? "number cui-ce-active" : "number", "div", i + 1));
        }
      }
      const dy = inset + first * lineHeight - top;
      ink.style.transform = "translate(" + (inset - left) + "px," + dy + "px)";
      gutter.style.paddingTop = Math.max(0, dy) + "px";
      gutter.style.transform = "translateY(" + Math.min(0, dy) + "px)";
      if (minimap) {
        const max = Math.max(0, input.scrollHeight - input.clientHeight);
        map.setAttribute("aria-valuemax", max);
        map.setAttribute("aria-valuenow", Math.round(Math.min(max, Math.max(0, top))));
        const h = Math.max(8, input.clientHeight * mapScale / lineHeight);
        thumb.style.height = h + "px";
        thumb.style.top = Math.min(Math.max(0, map.clientHeight - h), top * mapScale / lineHeight) + "px";
      }
    }
    function caret() {
      const offset = input.selectionDirection === "backward" ? input.selectionStart : input.selectionEnd;
      const i = locate(starts, offset);
      cursor.textContent = "Ln " + (i + 1) + ", Col " + (offset - starts[i] + 1);
      if (currentLine !== i) {
        gutter.children[currentLine - paintedStart]?.classList.remove("cui-ce-active");
        gutter.children[i - paintedStart]?.classList.add("cui-ce-active");
        currentLine = i;
      }
    }
    function scrollMap(event) {
      const pixels = event.clientY - map.getBoundingClientRect().top;
      input.scrollTop = pixels / mapScale * lineHeight - input.clientHeight / 2;
    }
    map.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      map.setPointerCapture(event.pointerId);
      scrollMap(event);
    };
    map.onpointermove = event => { if (map.hasPointerCapture(event.pointerId)) scrollMap(event); };
    map.onkeydown = event => {
      switch (event.key) {
        case "Home": input.scrollTop = 0; break;
        case "End": input.scrollTop = input.scrollHeight; break;
        case "ArrowUp": input.scrollTop -= lineHeight; break;
        case "ArrowDown": input.scrollTop += lineHeight; break;
        case "PageUp": input.scrollTop -= input.clientHeight; break;
        case "PageDown": input.scrollTop += input.clientHeight; break;
        default: return;
      }
      event.preventDefault();
    };
    function showMatch(index, reveal) {
      current = matches.length ? (index + matches.length) % matches.length : -1;
      prev.disabled = next.disabled = !matches.length;
      result.textContent = !search.value ? "" : current < 0 ? "No matches" : (current + 1) + " of " + matches.length;
      if (reveal && current >= 0) {
        const start = matches[current], i = locate(starts, start);
        input.setSelectionRange(start, start + search.value.length);
        input.scrollTop = (i + 0.5) * lineHeight + inset - input.clientHeight / 2;
        input.scrollLeft = 0;
        caret();
      }
      paintedStart = -1;
      render();
      if (reveal) {
        const hit = ink.querySelector(".cui-ce-hit");
        if (hit) {
          const x = hit.getBoundingClientRect().left - pane.getBoundingClientRect().left;
          if (x + hit.offsetWidth > input.clientWidth) input.scrollLeft = Math.max(0, x - input.clientWidth / 3);
          render();
        }
      }
    }
    function searchMatches(reveal) {
      const needle = search.value;
      matches = [];
      if (needle) {
        const literal = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        for (const hit of input.value.matchAll(literal)) matches.push(hit.index);
      }
      showMatch(reveal ? 0 : Math.max(0, locate(matches, input.selectionStart)), reveal);
      drawMap();
    }
    function find(text) {
      search.value = text;
      searchMatches(true);
      return matches.length;
    }
    search.oninput = () => searchMatches(true);
    prev.onclick = () => showMatch(current - 1, true);
    next.onclick = () => showMatch(current + 1, true);
    root.onkeydown = event => {
      if (event.isComposing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        const selected = input.value.slice(input.selectionStart, input.selectionEnd);
        if (event.target === input && selected && !selected.includes("\n")) find(selected);
        search.focus();
        search.select();
      } else if (event.key === "Enter" && event.target === search) {
        event.preventDefault();
        showMatch(current + (event.shiftKey ? -1 : 1), true);
      } else if (event.key === "Escape" && (search.value || toolbar.contains(event.target))) {
        event.preventDefault();
        find("");
        input.focus({ preventScroll: true });
      }
    };
    function refresh() {
      indexLines();
      caret();
      searchMatches(false);
    }
    input.oninput = () => { refresh(); onChange?.(input.value); };
    input.onscroll = render;
    input.onkeyup = input.onclick = input.onselect = input.onselectionchange = caret;
    const selection = () => { if (doc.activeElement === input) caret(); };
    doc.addEventListener("selectionchange", selection);
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { drawMap(); render(); });
    });
    observer.observe(work);
    observer.observe(input);
    const theme = new MutationObserver(drawMap);
    const themed = root.closest(".cui");
    if (themed) theme.observe(themed, { attributes: true, attributeFilter: ["data-theme", "style"] });
    const media = doc.defaultView.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", drawMap);
    refresh();
    return {
      getValue() { return input.value; },
      setValue(text) {
        input.value = text;
        input.setSelectionRange(0, 0);
        input.scrollTop = input.scrollLeft = 0;
        refresh();
      },
      find,
      focus() { input.focus(); },
      destroy() {
        observer.disconnect();
        theme.disconnect();
        media.removeEventListener("change", drawMap);
        doc.removeEventListener("selectionchange", selection);
        cancelAnimationFrame(frame);
        root.remove();
      },
    };
  };
})();
