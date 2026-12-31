import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const source = readFileSync(new URL("../renderer/grid.js", import.meta.url), "utf8");
const {createGrid} = await import("data:text/javascript," + encodeURIComponent(source));

// Deterministic frame delivery lets us interleave scrolling, edits and replies.
const frames = new Map();
let nextFrame = 0;
globalThis.requestAnimationFrame = fn => { frames.set(++nextFrame, fn); return nextFrame; };
globalThis.cancelAnimationFrame = id => frames.delete(id);
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
async function flush() {
  for (let n = 0; n < 10; ++n) {
    await Promise.resolve();
    if (!frames.size) return;
    const work = [...frames.values()];
    frames.clear();
    work.forEach(fn => fn());
  }
  assert.fail("render loop");
}

class Element {
  constructor(doc) {
    this.ownerDocument = doc;
    this.children = [];
    this.attrs = {};
    this.dataset = {};
    this.style = {setProperty(key, value) { this[key] = value; }};
    this.scrollTop = this.scrollLeft = this.offsetLeft = 0;
    this.clientHeight = 356;
    this.clientWidth = 640;
    this.offsetHeight = 36;
    this.offsetWidth = 120;
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  getAttribute(key) { return this.attrs[key]; }
  insertBefore(node, before) {
    node.parentElement = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node);
  }
  append(...nodes) { nodes.forEach(n => this.insertBefore(n, null)); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() {
    const nodes = this.parentElement.children;
    nodes.splice(nodes.indexOf(this), 1);
  }
  set textContent(value) { this.replaceChildren(); this.text = String(value); }
  get textContent() { return this.text; }
  focus() { this.ownerDocument.activeElement = this; }
  select() {}
  press(key, flags = {}) {
    this.onkeydown({target: this, key, ...flags, preventDefault() {}});
  }
}

const data = (offset, limit) => Array.from({length: limit}, (_, i) => ({id: offset + i, name: "A"}));
function setup(options = {}) {
  const doc = {createElement() { return new Element(this); }};
  const host = new Element(doc);
  const grid = createGrid(host, {
    columns: [{key: "id", label: "ID"}, {key: "name", label: "Name", editable: true}],
    rowCount: 10_000_000, load: data, ...options,
  });
  const [root] = host.children, [view, empty, status] = root.children, [head, body] = view.children;
  const cell = (index, col = 0) => body.children.find(n => Number(n.dataset.row) === index)?.children[col];
  return {grid, host, root, view, head, body, cell, empty, status, doc};
}

test("ten million rows, proportional jumps, pixel motion, bounded and ordered DOM", async () => {
  const {grid, view, body, cell} = setup();
  await flush();
  assert.equal(view.attrs["aria-rowcount"], "10000001");
  assert.equal(view.attrs["aria-activedescendant"], cell(0).id);
  assert.ok(parseInt(body.style.height) < 8_000_000);
  const bottom = parseInt(body.style.height) - 320;
  view.scrollTop = bottom / 2;
  view.onscroll();
  await flush();
  assert.equal(cell(4_999_995).textContent, "4999995");
  const retained = cell(5_000_000);
  view.scrollTop += 33;
  view.onscroll();
  await flush();
  assert.equal(cell(5_000_000), retained);
  assert.equal(parseFloat(retained.parentElement.style.top) - view.scrollTop, 127);
  assert.equal(view.attrs["aria-activedescendant"], undefined);
  grid.scrollTo(7_345_678);
  await flush();
  for (let i = 1; i <= 10; ++i) {
    view.scrollTop += 4096;
    view.onscroll();
    await flush();
    const index = 7_345_678 + i * 128;
    assert.equal(parseFloat(cell(index).parentElement.style.top) - view.scrollTop, 0);
    assert.ok(body.children.length <= 27);
    body.children.forEach((el, j) => assert.equal(el.attrs["aria-rowindex"], String(index - 8 + j + 2)));
  }
  view.scrollTop = bottom;
  view.onscroll();
  await flush();
  assert.equal(cell(9_999_999).textContent, "9999999");
  assert.equal(parseFloat(cell(9_999_999).parentElement.style.top) - bottom, 288);
  grid.dispose();
});

test("refresh and disposal suppress stale reads, evict cached pages and clamp the final request", async () => {
  const calls = [], errors = [];
  const {grid, host, cell, empty} = setup({
    load: (offset, limit) => new Promise((resolve, reject) => calls.push({offset, limit, resolve, reject})),
    error: e => errors.push(e),
  });
  await flush();
  grid.scrollTo(5);
  await flush();
  assert.equal(calls.length, 1);
  grid.refresh(2);
  await flush();
  assert.equal(calls[1].limit, 2);
  calls[1].resolve([{id:"new"}, {id:"<img src=x>"}]);
  await flush();
  calls[0].resolve(data(0, 128));
  await flush();
  assert.equal(cell(0).textContent, "new");
  assert.equal(cell(1).textContent, "<img src=x>");
  grid.refresh(0);
  await flush();
  assert.equal(empty.hidden, false);
  assert.equal(cell(0), undefined);
  grid.refresh(10);
  await flush();
  grid.dispose();
  grid.dispose();
  calls[2].reject(new Error("late"));
  await flush();
  assert.deepEqual(errors, []);
  assert.equal(host.children.length, 0);
});

test("fast jumps skip obsolete work and keep four reads in flight", async () => {
  const calls = [];
  const {grid, cell} = setup({
    load: (offset, limit) => new Promise(resolve => calls.push({offset, finish: () => resolve(data(offset, limit))})),
  });
  for (let i = 0; i < 20; i++) {
    grid.scrollTo(i * 128 + 20);
    await flush();
  }
  assert.equal(calls.length, 4);
  calls.forEach(c => c.finish());
  await flush();
  assert.equal(calls.length, 5);
  assert.equal(calls[4].offset, 19 * 128);
  calls[4].finish();
  await flush();
  assert.equal(cell(19 * 128 + 20).textContent, "2452");
  grid.dispose();
});

test("keyboard selection, resizing, external sort and asynchronous filter", async () => {
  const sorts = [], selections = [], queries = [];
  const {grid, root, view, head, cell} = setup({
    sort(key, direction) { sorts.push([key, direction]); },
    select: (...args) => selections.push(args),
    filter: query => new Promise(resolve => queries.push({query, resolve})),
  });
  await flush();
  view.press("End", {metaKey:true});
  await flush();
  assert.deepEqual(selections.at(-1), [9_999_999, "name"]);
  assert.equal(view.attrs["aria-activedescendant"], cell(9_999_999, 1).id);
  view.press("Home", {ctrlKey:true});
  view.press("ArrowUp");
  view.press("Shift");
  view.press("ArrowRight", {shiftKey:true});
  assert.match(root.style["--cg-columns"], /^130px /);
  view.press("Enter");
  await flush();
  view.press(" ");
  await flush();
  assert.deepEqual(sorts, [["id", "asc"], ["id", "desc"]]);
  assert.equal(head.children[0].attrs["aria-sort"], "descending");
  const old = grid.filter("old"), latest = grid.filter("latest");
  queries[1].resolve(3);
  await latest;
  queries[0].resolve(50);
  await old;
  await flush();
  assert.equal(view.attrs["aria-rowcount"], "4");
  assert.equal(cell(3), undefined);
  grid.dispose();
});

test("edits cancel, reject, persist without mutating source rows, and ignore obsolete commits", async () => {
  const writes = [], errors = [];
  const {grid, view, cell, doc, status} = setup({
    rowCount: 1, load: () => Object.freeze([Object.freeze({id: 1, name: "A"})]),
    edit: (...args) => new Promise((resolve, reject) => writes.push({args, resolve, reject})),
    error: err => errors.push(err),
  });
  await flush();
  view.press("ArrowRight");
  await flush();
  function edit(value, key = "Enter") {
    view.press("F2");
    const input = doc.activeElement;
    assert.equal(input.attrs["aria-label"], "Name, row 1");
    input.value = value;
    input.press(key);
    assert.equal(doc.activeElement, view);
  }
  edit("discard", "Escape");
  assert.equal(writes.length, 0);
  edit("bad");
  writes[0].reject(new Error("rejected"));
  await flush();
  assert.equal(errors[0].message, "rejected");
  assert.match(status.textContent, /save/);
  assert.equal(cell(0, 1).textContent, "A");
  edit("ok");
  assert.deepEqual(writes[1].args, [0, "name", "ok"]);
  writes[1].resolve();
  await flush();
  assert.equal(cell(0, 1).textContent, "ok");
  edit("obsolete");
  grid.refresh();
  writes[2].resolve();
  await flush();
  assert.equal(cell(0, 1).textContent, "A");
  grid.dispose();
});

test("short replies fail once and Enter retries the affected page", async () => {
  const errors = [];
  let attempts = 0;
  const {grid, view, cell} = setup({
    load: (...args) => ++attempts === 1 ? [] : data(...args),
    error: e => errors.push(e),
  });
  await flush();
  assert.equal(errors.length, 1);
  assert.equal(cell(0).textContent, "Unavailable");
  view.press("Enter");
  await flush();
  assert.equal(cell(0).textContent, "0");
  assert.equal(attempts, 2);
  grid.dispose();
});

test("the page cache reuses nearby data, then evicts the least recently used range", async () => {
  const calls = [];
  const {grid} = setup({load(offset, limit) {
    calls.push(offset);
    return data(offset, limit);
  }});
  await flush();
  for (let i = 1; i < 16; ++i) {
    grid.scrollTo(128 * i + 20);
    await flush();
  }
  grid.scrollTo(20);
  await flush();
  assert.equal(calls.length, 16);
  grid.scrollTo(128 * 16 + 20);
  await flush();
  grid.scrollTo(148);
  await flush();
  assert.deepEqual(calls.slice(16), [2048, 128]);
  grid.dispose();
});

test("an obsolete request cannot release a newer request for the same page", async () => {
  const calls = [], errors = [];
  const {grid, cell} = setup({
    load: () => new Promise((resolve, reject) => calls.push({resolve, reject})),
    error: reason => errors.push(reason),
  });
  await flush();
  grid.refresh();
  await flush();
  calls[0].reject(new Error("stale"));
  grid.scrollTo(5);
  await flush();
  assert.equal(calls.length, 2);
  assert.deepEqual(errors, []);
  calls[1].resolve(data(0, 128));
  await flush();
  assert.equal(cell(5).textContent, "5");
  grid.dispose();
});
