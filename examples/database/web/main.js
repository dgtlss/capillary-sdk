"use strict";
const $ = id => document.getElementById(id);
const format = n => n.toLocaleString("en-US");
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const objectSQL = name => "SELECT *\nFROM " + quote(name) + ";";
const samples = [
  ["Latest orders", "", "orders"],
  ["Sales by channel", "SELECT channel, COUNT(*) AS orders,\n       ROUND(SUM(total_usd), 2) AS sales_usd\nFROM orders WHERE status <> 'Refunded'\nGROUP BY channel ORDER BY sales_usd DESC;", "orders"],
  ["Revenue by city", "SELECT * FROM revenue_by_city\nORDER BY revenue_usd DESC;", "revenue_by_city"],
  ["Pending orders", "SELECT order_id, customer, city, total_usd, placed_at\nFROM pending_orders\nORDER BY order_id DESC;", "pending_orders"]
];
let source, schema, current, tabs = [], historySQL = [], expanded = new Set(), timer, sequence = 0;
const dialog = document.querySelector("dialog");

function element(tag, text, style) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (style) node.className = style;
  return node;
}
function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#" + id);
  svg.setAttribute("aria-hidden", true);
  svg.append(use);
  return svg;
}
function button(label, symbol, action) {
  const b = element("button");
  if (symbol) b.append(icon(symbol));
  if (label) b.append(element("span", label));
  b.onclick = action;
  return b;
}
for (const b of document.querySelectorAll("[data-icon]")) b.prepend(icon(b.dataset.icon));

function notify(message) {
  $("notice").firstElementChild.textContent = message.message || String(message);
  $("notice").hidden = false;
}
$("dismiss").onclick = () => $("notice").hidden = true;
function showSchema() {
  const tree = $("tree"), term = $("find").value.trim().toLowerCase();
  const top = tree.scrollTop;
  tree.replaceChildren();
  for (const kind of ["table", "view"]) {
    const items = schema.tables.filter(t => t.kind === kind && [t.name, ...t.fields.map(f => f[0])]
      .some(name => name.toLowerCase().includes(term)));
    if (!items.length) continue;
    const heading = element("h2", kind + "s");
    heading.append(element("small", items.length));
    tree.append(heading);
    for (const {name, fields} of items) {
      const row = element("div", undefined, "object" + (current?.table === name ? " current" : ""));
      const open = expanded.has(name);
      const toggle = button("", "arrow", () => {
        if (open) expanded.delete(name); else expanded.add(name);
        showSchema();
      });
      toggle.className = "toggle";
      toggle.setAttribute("aria-expanded", open);
      toggle.setAttribute("aria-label", "Columns of " + name);
      toggle.firstChild.style.transform = open ? "rotate(90deg)" : "";
      const link = button(name, kind === "table" ? "grid" : "eye", () => openQuery(name, objectSQL(name), name));
      link.title = "Browse " + name;
      row.append(toggle, link);
      tree.append(row);
      if (open) for (const [field, type, primary] of fields) {
        const insert = button(field, primary ? "key" : "", () => {
          const edit = $("sql");
          edit.setRangeText(quote(field), edit.selectionStart, edit.selectionEnd, "end");
          edit.focus();
          edit.oninput();
        });
        if (!primary) insert.prepend(element("i"));
        insert.className = "field";
        insert.append(element("small", type || "—"));
        insert.title = "Insert " + quote(field) + (primary ? " (primary key)" : "");
        tree.append(insert);
      }
    }
  }
  if (!tree.childElementCount) tree.append(element("p", term ? "No matches" : "No tables or views"));
  tree.scrollTop = top;
}
$("find").oninput = () => { if (schema) showSchema(); };

function highlight() {
  const text = $("sql").value, pre = $("syntax");
  const pattern = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\b(?:select|from|as|order|by|asc|desc|where|having|and|or|not|like|in|is|null|limit|offset|between|with|recursive|case|when|then|else|end|join|left|right|inner|outer|on|union|all|distinct|group|count|sum|round|avg|min|max|over|partition|cast|values|date|datetime)\b|\b\d+(?:\.\d+)?\b/gi;
  let start = 0;
  pre.replaceChildren();
  for (const match of text.matchAll(pattern)) {
    const token = match[0];
    pre.append(text.slice(start, match.index), element("span", token,
      /^[-/]/.test(token) ? "comment" : /^['"]/.test(token) ? "str" : /^\d/.test(token) ? "num" : "kw"));
    start = match.index + token.length;
  }
  pre.append(text.slice(start) + "\n");
  $("gutter").textContent = text.split("\n").map((_, i) => i + 1).join("\n");
  $("sql").onscroll();
}
$("sql").onscroll = () => {
  $("syntax").scrollTop = $("gutter").scrollTop = $("sql").scrollTop;
  $("syntax").scrollLeft = $("sql").scrollLeft;
};
$("sql").oninput = () => {
  if (!current) return;
  current.draft = $("sql").value;
  highlight();
  $("time").textContent = current.sql !== current.draft ? "Edited" : timing(current);
};
function resize(height) {
  document.querySelector("main").style.setProperty("--editor", Math.max(68, Math.min(height, innerHeight - 325)) + "px");
}
$("split").onpointerdown = e => $("split").setPointerCapture(e.pointerId);
$("split").onpointermove = e => {
  if ($("split").hasPointerCapture(e.pointerId)) resize(e.clientY - $("editor").offsetTop);
};
$("split").onkeydown = e => {
  if (e.key === "ArrowUp" || e.key === "ArrowDown") resize($("editor").offsetHeight + (e.key === "ArrowUp" ? -24 : 24));
};

function renderTabs() {
  $("tabs").replaceChildren();
  for (const tab of tabs) {
    const holder = element("div", undefined, tab === current ? "tab active" : "tab");
    const show = button(tab.title, "code", () => activate(tab));
    show.title = tab.title;
    show.setAttribute("aria-pressed", tab === current);
    holder.append(show);
    if (tabs.length > 1) {
      const close = button("", "close", () => {
        const i = tabs.indexOf(tab);
        tabs.splice(i, 1);
        if (current === tab) activate(tabs[Math.max(i - 1, 0)]);
        else renderTabs();
      });
      close.className = "remove";
      close.setAttribute("aria-label", "Close " + tab.title);
      holder.append(close);
    }
    $("tabs").append(holder);
  }
  $("tabs").querySelector(".active")?.scrollIntoView({block:"nearest", inline:"nearest"});
}
function activate(tab) {
  clearTimeout(timer);
  current = tab;
  $("notice").hidden = true;
  $("sql").value = tab.draft;
  $("sql").scrollTop = $("sql").scrollLeft = 0;
  $("filter").value = tab.filter;
  $("limit").value = tab.limit;
  renderTabs();
  highlight();
  showSchema();
  render();
}
function openQuery(title, sql = "", table = "") {
  if (!source) return;
  const old = sql && tabs.find(t => t.draft === sql);
  if (old) return activate(old);
  const tab = {title, draft:sql, sql:"", table, limit:100, offset:0, column:"", filter:"", sort:"", desc:false, selected:0};
  tabs.push(tab);
  activate(tab);
  if (sql) run(); else $("sql").focus();
}
function run() {
  if (!current || current.pending) return;
  clearTimeout(timer);
  if (!current.draft.trim()) return notify("Enter a SELECT query first.");
  $("filter").value = "";
  Object.assign(current, {sql:current.draft, sort:"", desc:false, column:"", filter:"", page:null});
  request(0, true);
}
async function request(offset, count) {
  const tab = current;
  const token = ++sequence;
  tab.pending = token;
  tab.error = "";
  if (count) tab.total = null;
  $("notice").hidden = true;
  $("time").textContent = "Running…";
  $("scroll").setAttribute("aria-busy", "true");
  controls();
  const {sql, filter, column, sort, desc, limit} = tab;
  const started = performance.now();
  try {
    const response = await capillary.invoke("query", {generation:source.generation, sql, filter, column, sort, desc, offset, limit, count});
    if (tab.pending !== token || !tabs.includes(tab)) return;
    tab.page = JSON.parse(response.page);
    tab.page.elapsed = Math.round(performance.now() - started);
    tab.offset = offset;
    tab.selected = 0;
    if (count && /^\d+$/.test(response.count.trim())) tab.total = Number(response.count);
    if (!tab.page.more && (tab.page.rows.length || !offset)) tab.total = offset + tab.page.rows.length;
    historySQL = [sql, ...historySQL.filter(item => item !== sql)].slice(0, 32);
  } catch (error) {
    if (tab.pending !== token) return;
    tab.page = null;
    tab.error = error.message;
  } finally {
    if (tab.pending === token) {
      tab.pending = 0;
      if (current === tab) render();
    }
  }
}
function timing(tab) {
  return tab.pending ? "Running…" : tab.page ? tab.page.ms + " ms" : "";
}
function controls() {
  const t = current, idle = !!t?.page && !t.pending;
  $("run").disabled = !t || !!t.pending;
  $("first").disabled = $("previous").disabled = !idle || !t.offset;
  $("next").disabled = !idle || !t.page.more;
  $("last").disabled = !idle || !t.page.more || t.total == null;
  $("page").disabled = !idle;
  $("limit").disabled = !t || !!t.pending;
  $("export").disabled = $("inspect").disabled = !idle || !t.page.rows.length;
  $("filter").disabled = $("column").disabled = !t?.sql;
}
function showCell(v) {
  if (v === null) return "NULL";
  if (typeof v !== "object") return String(v);
  if ("blob" in v) return "BLOB · " + format(v.blob) + " bytes";
  return v.integer ?? (v.text + "… [" + format(v.size) + " characters]");
}
function details() {
  const {page, selected} = current;
  const row = page?.rows[selected];
  $("details").hidden = !row || $("inspect").getAttribute("aria-pressed") !== "true";
  if ($("details").hidden) return;
  const list = document.querySelector("dl");
  list.replaceChildren();
  document.querySelector("#details h2").textContent = "Row " + format(current.offset + selected + 1);
  row.forEach((v,i) => list.append(element("dt", page.columns[i]), element("dd",
    showCell(v) + (v?.hex ? "\n" + v.hex + (v.blob > 32 ? "…" : "") : ""))));
}
function selectRow(index) {
  const row = document.querySelector("tbody").rows[index];
  if (!row) return;
  document.querySelector("tr.selected")?.classList.remove("selected");
  current.selected = index;
  row.classList.add("selected");
  details();
}
function sortColumn(name) {
  if (current.pending) return;
  const same = current.sort === name;
  current.sort = same && current.desc ? "" : name;
  current.desc = same && !current.desc;
  request(0, false);
}
function render() {
  const t = current, page = t.page, columns = page?.columns || [], rows = page?.rows || [];
  $("scroll").setAttribute("aria-busy", !!t.pending);
  $("time").textContent = t.draft !== t.sql && !t.pending ? "Edited" : timing(t);
  $("time").title = page ? "SQLite page read. Full request including startup and count took " + page.elapsed + " ms." : "";
  if (page && t.sql === t.draft && !t.pending) $("time").prepend(icon("check"));
  $("empty").hidden = !!rows.length;
  $("empty").textContent = t.error || (t.pending ? "Running query…" : page ? (t.filter ? "No matching rows. Clear the filter to see all results." : "No rows returned.") : "Write a query and press ⌘Enter to run it.");
  $("column").replaceChildren(new Option("All columns", ""));
  const head = document.querySelector("thead"), body = document.querySelector("tbody");
  head.replaceChildren();
  body.replaceChildren();
  if (columns.length) {
    const tr = head.insertRow();
    tr.append(element("th", "#"));
    columns.forEach((name, i) => {
      const th = element("th"), sort = button(name, "", () => sortColumn(name));
      const v = rows.find(r => r[i] != null)?.[i];
      const type = typeof v === "number" || v?.integer ? "#" : v?.blob != null ? "01" : /^\d{4}-\d\d-\d\d/.test(v) ? "◷" : "Aa";
      sort.prepend(element("i", type));
      sort.title = "Sort by " + name;
      if (name && name === t.sort) {
        sort.append(element("b", t.desc ? "↓" : "↑"));
        th.setAttribute("aria-sort", t.desc ? "descending" : "ascending");
      }
      th.append(sort);
      tr.append(th);
      if (name) $("column").add(new Option(name, name));
    });
  }
  if (t.column && !columns.length) $("column").add(new Option(t.column,t.column));
  $("column").value = t.column;
  for (const [i,row] of rows.entries()) {
    const tr = body.insertRow();
    tr.append(element("td", format(t.offset + i + 1)));
    tr.onclick = () => selectRow(i);
    tr.ondblclick = () => {
      $("inspect").setAttribute("aria-pressed", true);
      details();
    };
    row.forEach((v,j) => {
      const td = tr.insertCell();
      const text = showCell(v);
      td.title = text;
      if (source.sample && columns[j] === "status" && ["Delivered","Refunded","Shipped","Pending"].includes(v)) {
        td.append(element("span", v, "status " + v));
      } else if (typeof v === "number" || v?.integer) {
        td.className = "numeric";
        td.textContent = source.sample && typeof v === "number" && columns[j].endsWith("_usd") ? "$" + v.toFixed(2) : text;
      } else {
        td.textContent = text;
        if (v === null) td.className = "null";
        if (/^\d{4}-\d\d-\d\d /.test(text)) td.className = "date";
      }
    });
  }
  $("scroll").scrollTop = 0;
  if (rows.length) selectRow(t.selected); else details();
  $("page").value = Math.floor(t.offset/t.limit)+1;
  $("pages").textContent = page && t.total != null ? "of " + format(Math.max(1,Math.ceil(t.total/t.limit))) : "";
  $("range").textContent = !page ? "" : (rows.length ? format(t.offset+1) + "–" + format(t.offset+rows.length) : "0") +
    (t.total == null ? "" : " of " + format(t.total)) + " rows";
  controls();
}
function filter() {
  clearTimeout(timer);
  if (!current?.sql) return;
  current.filter = $("filter").value;
  current.column = $("column").value;
  request(0, true);
}
$("filter").oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(filter, 350);
};
$("filterForm").onsubmit = e => { e.preventDefault(); filter(); };
$("column").onchange = () => {
  current.column = $("column").value;
  if ($("filter").value) filter();
  $("filter").focus();
};
$("first").onclick = () => request(0, false);
$("previous").onclick = () => request(Math.max(0,current.offset-current.limit), false);
$("next").onclick = () => request(current.offset+current.limit, false);
$("last").onclick = () => request(Math.floor((current.total-1)/current.limit)*current.limit, false);
$("limit").onchange = () => {
  current.limit = Number($("limit").value);
  if (current.sql) request(0, false);
};
$("jump").onsubmit = e => {
  e.preventDefault();
  const n = Number($("page").value);
  const offset = (n-1)*current.limit;
  if (!Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(offset) || offset >= (current.total ?? Infinity)) {
    $("page").value = 1 + current.offset/current.limit;
    return notify("Enter a page in the result range.");
  }
  request(offset, false);
};
$("scroll").onkeydown = e => {
  if (!current?.page || !["ArrowUp","ArrowDown"].includes(e.key)) return;
  e.preventDefault();
  selectRow(current.selected + (e.key === "ArrowUp" ? -1 : 1));
  document.querySelector("tr.selected")?.scrollIntoView({block:"nearest"});
};
$("inspect").onclick = () => {
  $("inspect").setAttribute("aria-pressed", $("inspect").getAttribute("aria-pressed") !== "true");
  details();
};
$("new").onclick = () => openQuery("Query " + (tabs.length+1));
$("run").onclick = run;
$("history").onclick = () => {
  const records = $("records");
  records.replaceChildren();
  if (!historySQL.length) records.textContent = "Run a query to see it here.";
  for (const sql of historySQL) records.append(button(sql, "clock", () => {
    dialog.close();
    openQuery("History", sql);
  }));
  dialog.showModal();
};
$("done").onclick = () => dialog.close();
function csvCell(value) {
  let text = value === null ? "" : showCell(value);
  if (typeof value !== "number" && !value?.integer && /^\s*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"','""') + '"';
}
$("export").onclick = async () => {
  const {columns,rows} = current.page;
  const csv = [columns,...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
  try {
    if (await capillary.dialog.saveText("results.csv", csv)) notify("Saved " + format(rows.length) + " rows to CSV.");
  } catch (error) { notify(error); }
};
document.addEventListener("keydown", async e => {
  if (!e.metaKey || dialog.open) return;
  if (e.key === "Enter") { e.preventDefault(); run(); }
  if (e.key === "c" && current?.page && !String(window.getSelection()) && $("scroll").contains(document.activeElement)) {
    const row = current.page.rows[current.selected];
    if (!row) return;
    e.preventDefault();
    try { await capillary.clipboard.writeText(row.map(showCell).join("\t")); } catch (error) { notify(error); }
  }
});
function connect(next) {
  if (source && source.generation >= next.generation) return;
  source = next;
  schema = JSON.parse(next.catalog);
  $("name").textContent = $("name").title = schema.name;
  $("version").textContent = "SQLite " + schema.version;
  $("kind").textContent = source.sample ? "Sample database" : "Local database";
  $("find").value = "";
  $("notice").hidden = true;
  if (dialog.open) dialog.close();
  tabs = [];
  historySQL = [];
  const table = source.sample ? "orders" : schema.tables[0]?.name;
  expanded = new Set([table]);
  $("examples").hidden = !source.sample;
  $("sample").hidden = source.sample;
  document.body.dataset.ready = "true";
  if (source.sample) {
    samples[0][1] = schema.latest;
    openQuery(...samples[0]);
  }
  else if (table != null) openQuery(table, objectSQL(table), table);
  else openQuery("Query 1");
}
async function load(command) {
  if (!source) {
    $("empty").hidden = false;
    $("empty").textContent = "Opening SQLite… The first launch builds a million sample orders.";
  }
  try { connect(await capillary.invoke(command)); }
  catch (error) {
    notify(error);
    if (!source) {
      $("name").textContent = "No connection";
      $("empty").textContent = "Open a SQLite snapshot or the sample database.";
      $("sample").hidden = false;
      $("examples").hidden = true;
    }
  }
}
$("open").onclick = () => capillary.dialog.importFile().catch(notify);
$("sample").onclick = () => load("sample");
for (const preset of samples) $("presets").append(button(preset[0], "book", () => openQuery(...preset)));
capillary.on("opened", connect);
capillary.on("problem", notify);
capillary.on("menu", action => {
  if (dialog.open) return;
  if (action === "filter") $("filter").focus();
  else $(action)?.click();
});
controls();
load("source");
