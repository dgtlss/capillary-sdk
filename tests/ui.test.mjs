import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const file = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const source = file("ui/ui.js");
const Ledger = vm.runInNewContext(file("examples/ledger/web/book.js") + "\nLedger");

test("Ledger ships the standalone UI files unchanged", () => {
  for (const name of ["ui.js", "ui.css", "ui.d.ts"]) {
    assert.equal(file("examples/ledger/web/capillary-ui/" + name), file("ui/" + name));
  }
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|cssText/);
  assert.doesNotMatch(file("ui/ui.css"), /@import|url\(/);
});

// Geometry and key events are deterministic here. Ledger's smoke script checks
// actual focus, native events, storage and rendering in the system webview.
class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.style = {};
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.classList = { add() {}, remove() {} };
    this.clientHeight = 300;
    this.scrollTop = 0;
    this.offsetHeight = 30;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  removeAttribute(name) { delete this.attrs[name]; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes.flatMap(n => n.tag === "fragment" ? n.children : n); }
  querySelector() { return null; }
  focus() { this.focused = true; }
  press(key) { this.dispatchEvent(Object.assign(new Event("keydown"), { key })); }
}
function load() {
  const document = {
    documentElement: new Element("html"),
    createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    createDocumentFragment: () => new Element("fragment"),
  };
  const context = { document, AbortController, getComputedStyle: () => ({ direction: "ltr" }),
    ResizeObserver: class { observe() {} disconnect() {} } };
  vm.runInNewContext(source, context);
  return { ui: context.CapillaryUI, root: document.documentElement };
}

test("works without a bridge, with system defaults and an explicit platform", () => {
  const { ui, root } = load();
  ui.theme();
  assert.deepEqual(root.dataset, { platform: "generic", theme: "system" });
  ui.theme("dark", "windows");
  assert.deepEqual(root.dataset, { platform: "windows", theme: "dark" });
});

test("large tables bound DOM work and retain selection across scrolling and replacement", () => {
  const { ui } = load();
  const host = new Element("div");
  let active;
  const table = ui.table(host, {
    label: "Names", rowHeight: 30, columns: [{ label: "Value", render: String }],
    rows: Array.from({ length: 100000 }, (_, i) => i),
    onActivate: row => { active = row; },
  });
  const body = host.children[1];
  assert.equal(host.attrs["aria-rowcount"], "100001");
  host.press("End");
  host.press("Enter");
  assert.equal(active, 99999);
  assert.equal(body.children.at(-1).attrs["aria-rowindex"], "100001");
  assert.ok(host.scrollTop > 2900000);
  host.scrollTop = 0;
  host.dispatchEvent(new Event("scroll"));
  assert.ok(body.children.length < 20);
  assert.equal(body.children.at(-1).id, host.attrs["aria-activedescendant"]);
  host.press("Home");
  host.press("PageDown");
  assert.equal(table.index, 9);
  table.set([]);
  assert.equal(table.index, -1);
  assert.equal(body.children.length, 0);
  assert.equal(host.attrs["aria-activedescendant"], undefined);
  table.destroy();
  assert.equal(host.children.length, 0);
  assert.throws(() => ui.table(host, { label: "Bad", columns: [], rowHeight: 0 }), /row height/);
});

test("grid sorts stable copies and retains the active cell across virtual scrolling and updates", () => {
  const host = new Element("div");
  const rows = Object.freeze(Array.from({ length: 100000 }, (_, id) => ({ id, value: id % 3 })));
  const grid = load().ui.grid(host, {
    label: "Data", rows, sort: { column: 1, direction: "descending" },
    columns: [
      { label: "ID", render: r => String(r.id), compare: (a, b) => a.id - b.id },
      { label: "Value", render: r => String(r.value), compare: (a, b) => a.value - b.value },
      { label: "Read only", render: () => "text" },
    ],
  });
  const [head, body] = host.children;
  assert.deepEqual(grid.rows.slice(0, 2), [rows[2], rows[5]]);
  assert.equal(head.children[1].attrs["aria-sort"], "descending");
  host.press("ArrowRight");
  host.press("End");
  assert.equal(grid.selected, rows.at(-1));
  assert.equal(host.attrs["aria-activedescendant"], body.children.at(-1).children[1].id);
  head.children[1].children[0].onclick();
  assert.equal(grid.order.direction, "ascending");
  assert.equal(grid.selected, rows.at(-1));
  grid.sort(0, "descending");
  assert.equal(head.children[1].attrs["aria-sort"], undefined);
  assert.equal(grid.index, 0);
  assert.ok(body.children.length < 20);
  assert.throws(() => grid.sort(2), /sortable/);
  assert.equal(grid.edit(2), undefined);
  grid.set(rows.slice(0, 10), 1);
  assert.equal(grid.index, 8);
  assert.equal(grid.selected, rows[1]);
  grid.set([]);
  assert.equal(grid.selected, undefined);
  grid.destroy();
  assert.equal(host.attrs["aria-colcount"], undefined);
});

test("line and signed bar charts expose exact values with bounded keyboard navigation", () => {
  const host = new Element("div");
  const points = [{ label: "A", value: -5 }, { label: "B", value: 0 }, { label: "C", value: 5 }];
  const chart = load().ui.chart(host, { label: "Profit", points, format: n => n + " GBP" });
  const [plot] = host.children;
  assert.equal(plot.attrs["aria-valuetext"], "C · 5 GBP");
  const press = key => plot.onkeydown({ key, preventDefault() {} });
  press("ArrowLeft");
  assert.equal(plot.attrs["aria-valuetext"], "B · 0 GBP");
  press("Home");
  press("ArrowLeft");
  assert.equal(plot.attrs["aria-valuenow"], "1");
  assert.equal(plot.attrs["aria-valuetext"], "A · -5 GBP");
  chart.set(points, "bar");
  const bars = plot.children[0].children.filter(node => node.tag === "rect");
  assert.equal(bars.length, 3);
  assert.equal(bars[0].attrs.height, bars[2].attrs.height);
  assert.ok(Number(bars[0].attrs.y) > Number(bars[2].attrs.y));
  chart.set([points[1]], "line");
  assert.equal(plot.attrs["aria-valuemax"], "1");
  assert.throws(() => chart.set([{ label: "Bad", value: Infinity }]), /finite/);
  chart.set([]);
  assert.equal(host.children[0].textContent, "No data");
  chart.destroy();
  assert.equal(host.children.length, 0);
});

test("reorder keeps caller data intact and restores focus on reachable controls", () => {
  const host = new Element("div");
  const items = Object.freeze(["One", "Two", "Three"]);
  const changes = [];
  const control = load().ui.reorder(host, { label: "Order", items, onChange: next => changes.push(next) });
  const [list, status] = host.children;
  const first = list.children[0];
  assert.ok(first.children[1].disabled);
  first.children[2].onclick();
  assert.deepEqual(changes[0], ["Two", "One", "Three"]);
  first.children[2].onclick();
  assert.deepEqual(control.items, ["Two", "Three", "One"]);
  assert.equal(first.children[1].focused, true);
  assert.equal(first.children[2].disabled, true);
  assert.equal(status.textContent, "One moved to position 3 of 3");
  assert.equal(items[0], "One");
  control.destroy();
  assert.equal(host.children.length, 0);
});

test("grid CSV output uses the displayed order", () => {
  const grid = load().ui.grid(new Element("div"), {
    label: "Transactions", rows: Ledger.sample(new Date(2026, 1, 1)),
    columns: [{ label: "Amount", render: row => String(row.amount), compare: (a, b) => a.amount - b.amount }],
  });
  grid.sort(0);
  assert.match(Ledger.csv(grid.rows).split("\r\n")[1], /Studio rent.*,-980\.00$/);
});

test("virtual tree exposes sibling position, branch state and keyboard hierarchy", () => {
  const host = new Element("div");
  const children = Array.from({ length: 10000 }, (_, i) => ({ id: String(i), label: "Child " + i }));
  const tree = load().ui.tree(host, { label: "Folders", nodes: [{ id: "root", label: "Root", children }] });
  const body = host.children[0];
  assert.equal(tree.select("9999"), false);
  host.press("ArrowRight");
  assert.equal(body.children[0].attrs["aria-expanded"], "true");
  host.press("ArrowRight");
  assert.equal(tree.selected.id, "0");
  host.press("End");
  assert.equal(tree.selected.id, "9999");
  assert.ok(body.children.length < 20);
  assert.equal(body.children.at(-1).attrs["aria-posinset"], "10000");
  assert.equal(body.children.at(-1).attrs["aria-level"], "2");
  host.press("ArrowLeft");
  host.press("ArrowLeft");
  assert.equal(tree.selected.id, "root");
  assert.equal(body.children.length, 1);
  tree.set([]);
  assert.equal(tree.selected, undefined);
});

test("book protects unreadable data, failed writes and malformed entries", async () => {
  const entry = Ledger.sample(new Date(2026, 0, 1))[0];
  assert.equal(entry.date, "2025-12-28");
  let disk = { version: 1, rows: [{ ...entry, date: "2025-02-29" }] };
  let writes = 0;
  const book = Ledger.book({
    async get() { return disk; },
    async set() { writes++; throw Error("Disk full"); },
  }, "mine");
  await assert.rejects(book.load(), /Unrecognised/);
  await assert.rejects(book.save(null, entry));
  assert.equal(writes, 0);
  disk = { version: 1, rows: [entry] };
  await book.load();
  await assert.rejects(book.save(entry, { ...entry, amount: 0 }));
  await assert.rejects(book.save(entry), /Disk full/);
  assert.equal(writes, 1);
  assert.equal(book.rows.length, 1);
  assert.equal(book.rows[0], entry);
});

test("CSV quotes punctuation, defuses formula descriptions and keeps signed decimal amounts", () => {
  const entry = { ...Ledger.sample(new Date())[0], name: ' =SUM(1,2) "quoted"', amount: -5 };
  const csv = Ledger.csv([entry]);
  assert.ok(csv.includes('"\' =SUM(1,2) ""quoted"""'));
  assert.ok(csv.endsWith(",-0.05\r\n"));
});
