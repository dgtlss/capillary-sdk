"use strict";
const $ = s => document.querySelector(s);
const code = $("#code"), paint = $("#paint"), gutter = $("#gutter"), input = $("#query");
const lineHeight = 23, padding = 16;
const fmt = n => n.toLocaleString("en-US");
const bytes = text => new TextEncoder().encode(text).length;
const invoke = (name, data) => capillary.invoke(name, data);
let file, saved, source = "", starts = [0], outline = [], current = 0, language;
let pending = false, busy = false, revision = 0, analysis, searchTimer;
let hits = [], pattern, selected = -1, mode = "", sensitive = false;
let mapStart = 0, mapStep = 3, tileStart, tileEnd;

function notice(message) {
  $("#notice span").textContent = message;
  $("#notice").hidden = false;
}
$("#notice button").onclick = () => $("#notice").hidden = true;
function status(label) { $("#state").textContent = label; }
function lineAt(offset) {
  let low = 0, high = starts.length;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid;
  }
  return low;
}
function line(row) {
  return source.slice(starts[row], row + 1 < starts.length ? starts[row + 1] - 1 : source.length);
}
function caret() {
  return code.selectionDirection === "backward" ? code.selectionStart : code.selectionEnd;
}
function position() {
  const at = caret();
  current = lineAt(at);
  const symbol = outline.findLast(item => item.row <= current);
  const active = $("#symbols [aria-current]");
  if (active !== symbol?.button) {
    active?.removeAttribute("aria-current");
    symbol?.button.setAttribute("aria-current", "true");
  }
  $("#scope").textContent = symbol?.name || language;
  $("#jump span").textContent = "Ln " + fmt(current + 1) + ", Col " + fmt(at - starts[current] + 1);
  $("#active").style.top = (padding + current * lineHeight - code.scrollTop) + "px";
  gutter.querySelector(".here")?.classList.remove("here");
  gutter.querySelector('[data-row="' + current + '"]')?.classList.add("here");
}
function render() {
  pending = false;
  const first = Math.max(0, Math.floor((code.scrollTop - padding) / lineHeight));
  const end = Math.min(starts.length, first + Math.ceil(code.clientHeight / lineHeight) + 2);
  gutter.style.top = paint.style.top = (padding + first * lineHeight - code.scrollTop) + "px";
  const numbers = document.createDocumentFragment(), rows = document.createDocumentFragment();
  for (let row = first; row < end; row++) {
    const number = document.createElement("div");
    number.textContent = row + 1;
    number.dataset.row = row;
    numbers.append(number);
    const div = document.createElement("div");
    Syntax.highlight(div, line(row), pattern, language !== "Plain text");
    rows.append(div);
  }
  gutter.replaceChildren(numbers);
  paint.replaceChildren(rows);
  paint.style.textIndent = -code.scrollLeft + "px";
  position();
  drawMap(first);
}
function schedule() {
  if (!pending) { pending = true; setTimeout(render, 0); }
}
function reveal(offset, length = 0, focus = true, align = .32) {
  if (focus) code.focus({preventScroll:true});
  code.setSelectionRange(offset, offset + length);
  const row = lineAt(offset);
  code.scrollTop = Math.max(0, row * lineHeight - Math.floor(code.clientHeight * align / lineHeight) * lineHeight + padding - lineHeight);
  const col = source.slice(starts[row], offset).replace(/\t/g, "  ").length;
  const unit = parseFloat(getComputedStyle(code).fontSize) * .602;
  code.scrollLeft = (col + length) * unit < code.clientWidth - 24 ? 0 : Math.max(0, col * unit - 70);
  schedule();
}
function jump(row, focus = true) {
  reveal(starts[Math.min(starts.length - 1, Math.max(0, row))], 0, focus);
}
code.onscroll = schedule;
code.onselect = position;
document.addEventListener("selectionchange", () => { if (document.activeElement === code) position(); });
new ResizeObserver(schedule).observe(code);
gutter.onclick = event => {
  const row = Number(event.target.dataset.row);
  if (Number.isInteger(row)) {
    code.focus({preventScroll:true});
    code.setSelectionRange(starts[row], starts[row + 1] ?? source.length);
  }
};
gutter.onwheel = e => { code.scrollTop += e.deltaY; };

function outlineView() {
  outline = Syntax.symbols(source);
  const nav = $("#symbols");
  nav.replaceChildren();
  for (const item of outline) {
    const button = item.button = document.createElement("button");
    const icon = document.createElement("i"), name = document.createElement("span"), num = document.createElement("small");
    item.row = lineAt(item.pos);
    icon.className = item.kind;
    icon.textContent = { fn:"ƒ", type:"T", value:"◇" }[item.kind];
    name.textContent = item.name;
    num.textContent = item.row + 1;
    button.title = item.name + " · Line " + num.textContent;
    button.append(icon, name, num);
    button.onclick = () => jump(item.row);
    nav.append(button);
  }
  $("#total").textContent = outline.length === 500 ? "500+" : outline.length;
  if (!outline.length) {
    const label = document.createElement("p");
    label.textContent = "No declarations found";
    nav.append(label);
  }
  position();
}

// The minimap follows the user's viewport through a local slice of the file.
function drawMap(first) {
  const canvas = $("#minimap canvas"), {clientWidth:w, clientHeight:h} = canvas;
  if (!w || !h) return;
  const ratio = devicePixelRatio;
  canvas.width = w * ratio; canvas.height = h * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const visible = code.clientHeight / lineHeight;
  const rows = Math.floor((h - 20) / mapStep);
  mapStart = Math.max(0, Math.min(starts.length - rows, Math.floor(first - (rows - visible) * first / Math.max(1, starts.length - visible))));
  const palette = {kw:"#bd91ef",num:"#f9ae75",str:"#9dd988",fn:"#70adfd",type:"#62d9c1",comment:"#73849a",op:"#e28da2"};
  const unit = (w - 13) / 78;
  ctx.globalAlpha = .65;
  for (let i = 0; i < rows && mapStart + i < starts.length; i++) {
    const text = line(mapStart + i).slice(0, 78);
    for (const t of text.matchAll(Syntax.tokens)) {
      ctx.fillStyle = palette[Syntax.kind(t[0], text.slice(t.index + t[0].length))] || "#a8b5c7";
      ctx.fillRect(7 + t.index * unit, 11 + i * mapStep, Math.max(1, unit * t[0].length - .4), 1.6);
    }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#91a9c01f";
  ctx.fillRect(0, 10 + (first - mapStart) * mapStep, w, visible * mapStep);
  ctx.fillStyle = "#6ce0c2";
  ctx.fillRect(0, 10 + (first - mapStart) * mapStep, 2, visible * mapStep);
}
$("#minimap").onclick = e => {
  if (!e.detail) return command("jump");
  jump(mapStart + Math.floor((e.offsetY - 10) / mapStep));
};
$("#minimap").onwheel = e => { code.scrollTop += e.deltaY; };
$("#toggleMap").onclick = () => {
  $("#minimap").hidden = !$("#minimap").hidden;
  $("#toggleMap").setAttribute("aria-pressed", String(!$("#minimap").hidden));
};

// Render contours from the editable numeric literal, never execute the file.
function terrainView() {
  const tile = $("#tile");
  tile.hidden = true;
  const heights = outline.find(o => o.name === "heights");
  if (!file.sample || !heights) return;
  tileStart = heights.row + 1;
  tileEnd = tileStart + 65536;
  if (tileEnd >= starts.length || line(tileEnd).trim() !== "])") return;
  const data = new Uint16Array(65536);
  let min = Infinity, max = 0;
  for (let i = 0; i < data.length; i++) {
    const match = /^\s*(\d+),\s*$/.exec(line(tileStart + i));
    if (!match || Number(match[1]) > 65535) return;
    const z = data[i] = Number(match[1]);
    min = Math.min(min, z); max = Math.max(max, z);
  }
  const ctx = $("#terrain canvas").getContext("2d"), image = ctx.createImageData(256, 256);
  const ramp = [[27,57,89],[24,104,112],[72,182,152],[220,239,163]];
  for (let i = 0; i < data.length; i++) {
    const t = 3 * (data[i] - min) / (max - min || 1), a = Math.min(2, Math.floor(t));
    const contour = Math.floor(data[i] / 190);
    const edge = (i % 256 && Math.floor(data[i-1] / 190) !== contour) ||
      (i >= 256 && Math.floor(data[i-256] / 190) !== contour);
    for (let c = 0; c < 3; c++) {
      const color = ramp[a][c] + (ramp[a+1][c] - ramp[a][c]) * (t - a);
      image.data[4*i+c] = edge ? color * .58 : color;
    }
    image.data[4*i+3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  $("#low").textContent = fmt(min) + " m";
  $("#high").textContent = fmt(max) + " m";
  tile.hidden = false;
}
function sampleRow(e) {
  const r = $("#terrain").getBoundingClientRect();
  const coord = n => Math.max(0, Math.min(255, Math.floor(256 * n)));
  return tileStart + coord((e.clientY - r.top) / r.height) * 256 + coord((e.clientX - r.left) / r.width);
}
$("#terrain").onmousemove = e => {
  const row = sampleRow(e);
  $("#terrain").title = line(row).trim().replace(",", " m") + " · Line " + fmt(row + 1);
};
$("#terrain").onclick = e => jump(e.detail ? sampleRow(e) : tileStart + 32896);

// Index UTF-16 offsets, the same units as textarea selectionStart/End.
function index() {
  starts = [0];
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) starts.push(i + 1);
  $("#count").textContent = fmt(starts.length) + (starts.length === 1 ? " line" : " lines");
}
function diskText() {
  return file.eol === "\n" ? source : source.replaceAll("\n", file.eol);
}
function analyze() {
  const n = bytes(diskText());
  $("#size").textContent = n > 1048576 ? (n / 1048576).toFixed(1) + " MiB" :
    n >= 1024 ? Math.round(n / 1024) + " KiB" : n + " B";
  outlineView();
  terrainView();
  if (mode === "find") search(false);
}
function changed() {
  source = code.value;
  revision++;
  index();
  const dirty = source !== saved;
  $("#dirty").hidden = !dirty;
  status(dirty ? "Modified" : file.sample ? "Sample" : file.id ? "Saved" : "Draft");
  clearTimeout(analysis);
  analysis = setTimeout(analyze, 200);
  schedule();
}
code.oninput = changed;
code.onkeydown = e => {
  if (e.isComposing) return;
  if (e.key === "Escape" && mode) closeBar();
  if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    document.execCommand("insertText", false, "  ");
  }
  if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const before = source.slice(starts[lineAt(code.selectionStart)], code.selectionStart);
    const indent = before.match(/^[ \t]*/)[0] + (/[{[(]\s*$/.test(before) ? "  " : "");
    if (indent) {
      e.preventDefault();
      document.execCommand("insertText", false, "\n" + indent);
    }
  }
};
function load(info, text) {
  const eol = info.eol || "\n";
  file = {...info, eol};
  language = Syntax.languages[info.name.split(".").pop().toLowerCase()] || "Plain text";
  $("#format").textContent = eol === "\n" ? "LF" : eol === "\r" ? "CR" : "CRLF";
  $("#language").textContent = language;
  $("#filename").textContent = info.name;
  $("#filename").title = info.name;
  $("#filetype").textContent = language === "Plain text" ? "TXT" : info.name.split(".").pop().toUpperCase();
  $("#sample").hidden = !!info.sample;
  capillary.window.setTitle(info.name + " — Contour").catch(e => notice(e.message));
  code.value = text;
  saved = source = code.value;
  revision++;
  index();
  $("#dirty").hidden = true;
  status(info.sample ? "Sample" : info.id ? "Saved" : "Draft");
  $("#notice").hidden = true;
  $("#symbols").scrollTop = 0;
  clearTimeout(analysis);
  closeBar();
  analyze();
  if (info.sample) {
    const pos = source.indexOf("return mix(north, south, dy)") + "return mix(north, south, dy)".length;
    reveal(pos, 0, true, .47);
  } else reveal(0);
  render();
}

function closeBar() {
  mode = "";
  clearTimeout(searchTimer);
  pattern = null; hits = []; selected = -1;
  $("#bar").hidden = true;
  code.focus({preventScroll:true});
  schedule();
}
function bar(which) {
  const selection = source.slice(code.selectionStart, Math.min(code.selectionEnd, code.selectionStart + 513));
  const find = which === "find";
  mode = which;
  $("#bar").hidden = false;
  $("#case").hidden = $("#previous").hidden = !find;
  $("#next").title = find ? "Next (⌘G)" : "Go to line (Enter)";
  $("#next").setAttribute("aria-label", find ? "Next match" : "Go to line");
  input.placeholder = find ? "Find in file" : "Go to line";
  input.setAttribute("aria-label", input.placeholder);
  input.value = find ? selection.length <= 512 && !selection.includes("\n") && selection || lastQuery : String(current + 1);
  input.focus(); input.select();
  search(false);
}
let lastQuery = "";
function search(move) {
  clearTimeout(searchTimer);
  hits = []; selected = -1; pattern = null;
  const query = input.value;
  if (mode === "jump") {
    $("#matches").textContent = "1 – " + fmt(starts.length);
  } else if (mode === "find") {
    lastQuery = query;
    if (query) {
      pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), sensitive ? "g" : "gi");
      for (const match of source.matchAll(pattern)) {
        hits.push(match.index);
        if (hits.length >= 100000) break;
      }
      if (move && hits.length) {
        const nearest = hits.findIndex(pos => pos >= code.selectionStart);
        selectHit(nearest === -1 ? 0 : nearest);
      } else {
        selected = hits.indexOf(code.selectionStart);
        reportHits();
      }
    } else $("#matches").textContent = "";
  }
  schedule();
}
function reportHits() {
  $("#matches").textContent = hits.length ? (selected < 0 ? "" : fmt(selected + 1) + " of ") +
    fmt(hits.length) + (hits.length === 100000 ? "+" : "") : "No matches";
}
function selectHit(i) {
  selected = i;
  reveal(hits[i], lastQuery.length, false);
  reportHits();
}
function next(direction) {
  if (!mode) bar("find");
  if (mode === "jump") {
    const row = Number(input.value);
    if (Number.isInteger(row) && row > 0 && row <= starts.length) {
      closeBar(); jump(row - 1);
    } else { $("#matches").textContent = "Invalid line"; input.select(); }
    return;
  }
  clearTimeout(searchTimer);
  if (input.value !== lastQuery) { search(true); return; }
  if (!hits.length) return;
  let i = selected + direction;
  if (selected < 0 || hits[selected] !== code.selectionStart) {
    i = direction > 0 ? hits.findIndex(pos => pos >= code.selectionStart) : hits.findLastIndex(pos => pos < code.selectionStart);
    if (direction > 0 && i < 0) i = 0;
  }
  selectHit((i + hits.length) % hits.length);
}
input.oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => search(true), 65);
};
input.onkeydown = e => {
  if (e.key === "Enter") next(e.shiftKey ? -1 : 1);
};
$("#bar").onkeydown = e => { if (e.key === "Escape") closeBar(); };
$("#case").onclick = () => {
  sensitive = !sensitive;
  $("#case").setAttribute("aria-pressed", String(sensitive));
  input.focus(); search(true);
};
$("#dismiss").onclick = closeBar;

async function accept(info) {
  const chunks = [];
  for (let offset = 0; offset < info.size;) {
    status("Opening " + Math.floor(100 * offset / info.size) + "%");
    const part = await invoke("read", {id:info.id, offset});
    chunks.push(part.text);
    offset = part.next;
  }
  const text = chunks.join("");
  // Textarea normalizes line endings. Refuse mixed files before replacing the active file.
  const eol = text.match(/\r\n|\r|\n/)?.[0] || "\n";
  let start = 0, count = 1;
  for (const match of text.matchAll(/\r\n|\r|\n|$/g)) {
    if (match.index - start > 65536 || count++ > 500000) {
      throw Error("Choose a file with up to 500,000 lines and 65,536 characters per line.");
    }
    if (match[0] && match[0] !== eol) throw Error("Mixed line endings. Convert the file to LF or CRLF before opening.");
    start = match.index + eol.length;
  }
  await invoke("activate", info.id);
  load({...info, eol}, text);
}
async function save(copy) {
  const text = diskText(), snapshot = source;
  if (text.includes("\0")) throw Error("Remove NUL characters before saving.");
  if (copy || !file.id) {
    if (bytes(JSON.stringify({name:file.name, text})) > 1048400) {
      throw Error("Save a Copy needs less than 1 MiB of encoded text. Use Save for an opened file.");
    }
    if (!await capillary.dialog.saveText(file.name, text)) return;
  } else {
    const id = file.id;
    const size = bytes(text);
    if (size > 16777216) throw Error("The edited file exceeds 16 MiB.");
    await invoke("begin", {id, size});
    for (let start = 0; start < text.length;) {
      let end = Math.min(text.length, start + 150000);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
      await invoke("append", {id, text:text.slice(start, end)});
      start = end;
    }
    await invoke("commit", id);
  }
  if (!copy || !file.id) saved = snapshot;
  $("#dirty").hidden = saved === source;
  status(saved !== source ? "Modified" : "Saved");
}
async function command(action) {
  if (action === "outline") {
    $("#outline").setAttribute("aria-pressed", String(!document.body.classList.toggle("closed")));
    return;
  }
  if (busy || !file) return;
  if (action === "find" || action === "jump") return bar(action);
  if (action === "next" || action === "previous") return next(action === "next" ? 1 : -1);
  busy = true;
  try {
    $("#notice").hidden = true;
    if (action === "save" || action === "copy") return await save(action === "copy");
    const before = revision;
    if (source !== saved && !await capillary.dialog.confirm("Discard unsaved changes?", "Your edits to " + file.name + " will be lost.", "Discard")) return;
    if (before !== revision) return;
    code.readOnly = true;
    if (action === "open") {
      const info = await pick();
      if (info) await accept(info);
    } else if (action === "sample" || action === "new") {
      const sample = action === "sample";
      const text = sample ? await invoke("sample") : "";
      await invoke("activate", 0);
      load({name:sample ? "terrain.ts" : "untitled.ts", sample}, text);
    }
  } catch (e) {
    notice(e.message);
    status(source !== saved ? "Modified" : "Ready");
  } finally { code.readOnly = false; busy = false; }
}
async function pick() {
  let opened, failed;
  const result = new Promise(resolve => {
    opened = capillary.on("opened", info => resolve({info}));
    failed = capillary.on("problem", error => resolve({error}));
  });
  try {
    if (!await capillary.dialog.importFile()) return null;
    const {error, info} = await result;
    if (error) throw Error(error);
    return info;
  } finally { opened(); failed(); }
}
for (const id of ["new","sample","open","save","find","previous","next","jump","outline"]) {
  $("#" + id).onclick = () => command(id);
}
capillary.on("action", command);
(async () => {
  try {
    load({name:"terrain.ts", sample:true}, await invoke("sample"));
    document.body.dataset.loaded = "true";
  } catch(e) { notice(e.message); }
})();
