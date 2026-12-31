import {createGrid} from "./capillary-modules/grid.js";
import {checkpoint} from "./capillary-modules/application.js";

const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString("en-US");
const invoke = (name, data) => capillary.invoke(name, data);
const prefs = checkpoint("workspace", 1, p => typeof p?.chart === "boolean" &&
  typeof p.sidebar === "boolean" && [100000, 10000000].includes(p.size));
let options = {chart:true, sidebar:true, size:100000};
let source, grid, ticket = 0, chartVersion = 0, field = 0, selection = 0, timer;
let indexing = null;
let sort = {column:999, desc:false}, busy = false, paused = false;
function problem(error) {
  $("notice").firstElementChild.textContent = error?.message || String(error);
  $("notice").hidden = false;
}
function layout(save = true) {
  document.body.classList.toggle("collapsed", !options.sidebar);
  $("chart").hidden = !options.chart;
  $("stats").setAttribute("aria-pressed", options.chart);
  if (save) prefs.save(options).catch(problem);
}
function status() {
  const d = source;
  $("count").textContent = fmt(d.count) + (d.count === d.total ? "" : " of " + fmt(d.total)) + " rows";
  $("changes").textContent = d.changed ? fmt(d.changed) + " edited" : "";
  $("revert").disabled = !d.changed || busy;
  $("export").disabled = busy || !d.count;
  $("search").disabled = d.loading;
  $("cancel").hidden = !busy && !d.loading;
  $("cancel").textContent = paused ? "Resume" : d.loading ? "Pause" : "Cancel";
  $("clear").hidden = !$("search").value && sort.column === 999;
  $("progress").textContent = d.loading ? paused ? "Paused" : "Indexing" +
    (d.kind === "CSV" ? " " + Math.floor(100*d.scanned/d.size) + "%" : "…") : "";
}
async function page(offset, limit, generation = source.generation) {
  const rows = [];
  while (rows.length < limit) {
    const part = await invoke("page", {generation, offset:offset+rows.length, limit:limit-rows.length});
    if (!part.length) throw Error("The view has changed.");
    rows.push(...part);
  }
  return rows;
}
function element(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
function item(id, icon, text, current, action) {
  const button = document.createElement("button");
  button.append(element("i", icon), element("span", text));
  button.title = text;
  button.setAttribute("aria-current", current);
  button.onclick = () => Promise.resolve(action()).catch(problem);
  $(id).append(button);
}
async function confirmDiscard() {
  return !source?.changed || await capillary.dialog.confirm("Discard session edits?", "The original file will stay unchanged.", "Discard");
}
function sources() {
  $("sources").replaceChildren();
  for (const n of [100000, 10000000]) {
    const current = source.kind === "Sample" && source.total === n;
    item("sources", "⊞", n === 100000 ? "Orders" : "Orders · 10M", current, async () => {
      if (current || !await confirmDiscard()) return;
      await open(await invoke("sample", n));
      options.size = n;
      layout();
    });
  }
  if (source.kind === "CSV") item("sources", "⊞", source.name, true, () => $("search").focus());
  for (const table of source.tables) {
    item("sources", "⊞", table, table === source.table, async () => {
      if (table !== source.table && await confirmDiscard()) await open(await invoke("table", table));
    });
  }
}
function chooseColumn(i) {
  field = i;
  $("field").selectedIndex = i;
  [...$("columns").children].forEach((el,j) => el.setAttribute("aria-current", j === i));
  if (!options.chart) { options.chart = true; layout(); }
  distribution();
}
async function distribution() {
  const version = ++chartVersion;
  if (!options.chart) return;
  try {
    const rows = await page(0, Math.min(256, source.count));
    if (version !== chartVersion) return;
    const totals = new Map();
    for (const row of rows) totals.set(row[field], (totals.get(row[field]) || 0) + 1);
    const top = [...totals].sort((a,b) => b[1]-a[1]).slice(0,4);
    $("scope").textContent = "First " + rows.length + " rows";
    $("bars").replaceChildren();
    for (const [value, n] of top) {
      const bar = element("div", ""), track = element("div", ""), fill = element("b", "");
      bar.className = "bar";
      bar.title = (value || "(empty)") + " · " + n + " rows";
      fill.style.width = n * 100 / rows.length + "%";
      track.append(fill);
      bar.append(element("span", value || "(empty)"), element("strong", (n*100/rows.length).toFixed(1)+"%"), track);
      $("bars").append(bar);
    }
  } catch (error) { if (version === chartVersion) problem(error); }
}
async function query(text, nextSort) {
  if (source.loading) throw Error("Finish indexing before sorting.");
  const id = ++ticket;
  busy = true;
  status();
  try {
    let p = await invoke("query", {generation:source.generation, ticket:id, text, ...nextSort});
    while (id === ticket && !p.done) {
      $("progress").textContent = "Scanning " + Math.floor(p.cursor * 100/source.total) + "%";
      p = await invoke("scan", id);
    }
    if (id !== ticket) return;
    sort = nextSort;
    source.count = p.count;
    selection = 0;
    $("jump").value = "1";
    distribution();
    return p.count;
  } finally {
    if (id === ticket) { busy = false; status(); }
  }
}
function mount() {
  grid?.dispose();
  const d = source;
  const sample = d.kind === "Sample";
  grid = createGrid($("grid"), {
    label:d.table || d.name, rowCount:d.count, rowHeight:35,
    columns:d.columns.map((name,i) => ({
      key:"c"+i, label:name || "Field "+(i+1), editable:true,
      width:sample ? [116,undefined,114,116,120,80,105][i] : 166,
      align:sample && i > 4 ? "end" : "start"
    })),
    async load(offset, limit) {
      const rows = await page(offset, limit, d.generation);
      return rows.map(row => Object.fromEntries(row.map((value,i)=>["c"+i,value])));
    },
    async edit(row, key, value) {
      d.changed = await invoke("edit", {generation:d.generation, row, column:Number(key.slice(1)), value});
      if (d === source) { status(); distribution(); }
    },
    filter:text => query(text, sort),
    sort:(key, direction) => query($("search").value, {column:Number(key.slice(1)), desc:direction==="desc"}),
    select(row) { selection = row; $("jump").value = String(row+1); },
    error:problem
  });
}
async function index(d) {
  if (indexing === d) return;
  indexing = d;
  try {
    while (d === source && d.loading && !paused) {
      const next = await invoke("step", d.generation);
      if (d !== source) return;
      Object.assign(d, next);
      status();
      if (!d.loading || paused) { grid.refresh(d.count); distribution(); }
    }
    if (d === source && !d.loading) document.body.dataset.loaded = d.kind;
  } catch (error) {
    if (d === source) { paused = true; status(); problem(error); }
  } finally {
    if (indexing === d) indexing = null;
  }
}
async function open(d) {
  ++ticket;
  clearTimeout(timer);
  source = d;
  selection = 0;
  busy = paused = false;
  delete document.body.dataset.loaded;
  $("notice").hidden = true;
  $("title").textContent = d.table || d.name;
  $("kind").textContent = d.kind === "SQLite" ? d.name : d.kind;
  $("search").value = "";
  $("jump").value = "1";
  sort = {column:999, desc:false};
  field = d.kind === "Sample" ? 4 : 0;
  sources();
  $("fields").textContent = d.columns.length;
  $("columns").replaceChildren();
  $("field").replaceChildren();
  d.columns.forEach((name,i) => {
    const label = name || "Field "+(i+1);
    item("columns", d.kind === "Sample" && i > 4 ? "#" : "T", label, i===field, () => chooseColumn(i));
    $("field").append(element("option", label));
  });
  $("field").selectedIndex = field;
  status();
  mount();
  distribution();
  await index(d);
}
async function clear() {
  clearTimeout(timer);
  $("search").value = "";
  await query("", {column:999, desc:false});
  mount();
}
async function exportCSV() {
  const d = source, start = selection, version = ticket;
  const n = Math.min(d.count-start, 500);
  if (!await capillary.dialog.confirm("Export " + fmt(n) + " rows?", "Starting at row " + fmt(start+1) + " in this view. Formula-like text will be escaped.", "Save CSV")) return;
  if (d !== source || busy || version !== ticket) return;
  // Read incrementally so a wide SQLite result cannot allocate hundreds of
  // megabytes for a dialog that only accepts one.
  const rows = [];
  let bytes = 0;
  while (rows.length < n) {
    const part = await invoke("page", {generation:d.generation, offset:start+rows.length, limit:n-rows.length});
    if (!part.length || d !== source || busy || version !== ticket) throw Error("View changed during export.");
    for (const row of part) for (const value of row) bytes += value.length+3;
    if (bytes > 1000000) throw Error("Export exceeds 1 MB. Filter to fewer rows.");
    rows.push(...part);
  }
  const quote = s => '"' + (/^\s*[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"','""') + '"';
  const text = [d.columns,...rows].map(row => row.map(quote).join(",")).join("\r\n") + "\r\n";
  if (new TextEncoder().encode(JSON.stringify(text)).length > 1000000) throw Error("Export exceeds 1 MB. Filter to fewer rows.");
  await capillary.dialog.saveText("selection.csv", text);
}
$("open").onclick = async () => {
  try { if (await confirmDiscard()) await capillary.dialog.importFile(); } catch (e) { problem(e); }
};
$("export").onclick = () => exportCSV().catch(problem);
$("dismiss").onclick = () => { $("notice").hidden = true; };
$("sidebar").onclick = () => { options.sidebar = !options.sidebar; layout(); };
$("stats").onclick = () => { options.chart = !options.chart; layout(); distribution(); };
$("field").onchange = () => chooseColumn($("field").selectedIndex);
$("revert").onclick = async () => {
  try {
    if (!await confirmDiscard()) return;
    await invoke("revert", source.generation);
    source.changed = 0;
    if (source.loading) { grid.refresh(source.count); status(); distribution(); }
    else await clear();
  } catch (e) { problem(e); }
};
$("search").oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(() => grid.filter($("search").value), 230);
};
$("clear").onclick = () => clear().catch(problem);
$("cancel").onclick = () => {
  if (!source.loading) return clear().catch(problem);
  paused = !paused;
  status();
  if (!paused) index(source);
};
$("jump").onkeydown = event => {
  if (event.key !== "Enter") return;
  const row = Number($("jump").value)-1;
  if (Number.isInteger(row) && row>=0 && row<source.count) {
    selection = row;
    grid.scrollTo(row);
  } else $("jump").value = String(selection+1);
};
if (capillary.app.platform !== "macos") $("shortcut").textContent = "Ctrl O";
document.addEventListener("keydown", e => {
  if (!(e.metaKey || e.ctrlKey)) return;
  const key = e.key.toLowerCase();
  if (!["o","f","g"].includes(key)) return;
  e.preventDefault();
  if (key === "o") $("open").click();
  else $(key === "f" ? "search" : "jump").select();
});
capillary.on("opened", () => invoke("info").then(open).catch(problem));
capillary.on("problem", problem);
async function start() {
  options = await prefs.restore().catch(problem) || options;
  layout(false);
  let d = await invoke("info");
  if (d.kind === "Sample" && options.size !== d.count) d = await invoke("sample", options.size);
  await open(d);
}
start().catch(problem);
