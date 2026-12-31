import { uiTest } from "./ui-browser.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const file = name => readFileSync(new URL("../ui/" + name, import.meta.url), "utf8");
const components = ["data-grid", "code-editor"];
test("data controls are dependency-free classic scripts with local styles", () => {
  for (const name of components) {
    const js = file(name + ".js");
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|cssText|^import\s|fetch\(/);
    assert.doesNotMatch(file(name + ".css"), /@import|url\(/);
    assert.match(file(name + ".d.ts"), /declare function Capillary/);
  }
});

let playwright;
try { playwright = require("playwright"); }
catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
const engine = process.env.UI_ENGINE || "chromium";
const skip = playwright ? false : "Install Playwright to run browser checks";

test("data controls in " + engine, { skip }, async t => {
  const browser = await playwright[engine].launch({ executablePath: process.env.UI_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 800 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const names = ["ui", ...components];
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Data controls</title>
    ${names.map(n => `<link rel="stylesheet" href="/${n}.css"><script defer src="/${n}.js"></script>`).join("")}
    <link rel="stylesheet" href="/test.css">
    <main><h1>Data controls</h1><div id="grid"></div><div id="editor"></div></main></html>`;
  await page.route("https://ui.test/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!name) return route.fulfill({
      headers: { "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'" },
      contentType: "text/html", body: html,
    });
    const body = name === "test.css" ? "#grid,#editor{height:340px;margin:10px}" : file(name);
    return route.fulfill({ contentType: name.endsWith(".css") ? "text/css" : "text/javascript", body });
  });
  await page.goto("https://ui.test/");
  await page.evaluate(() => {
    CapillaryUI.theme("light");
    window.reads = 0;
    window.gridApi = CapillaryDataGrid(document.querySelector("#grid"), {
      label: "Orders", rowCount: 1_000_000, rowHeight: 40,
      getRow: i => {
        window.reads++;
        return { id: i + 1, name: "Order " + (i + 1), status: i % 3 ? "Ready" : "Pending" };
      },
      columns: [
        { key: "id", label: "ID", width: 108, align: "end" },
        { key: "name", label: "Name", editable: true },
        { key: "status", label: "Status", width: 140 },
      ],
      onEdit(index, key, value) { window.edit = [index, key, value]; },
    });
    window.editorApi = CapillaryCodeEditor(document.querySelector("#editor"), {
      label: "Source", value: "const greeting = 'Hello';\nconsole.log(greeting);\n/* comment\ncontinued */\n" +
        Array.from({ length: 1000 }, (_, i) => "const x" + i + " = " + i + ";").join("\n"),
      onChange(value) { window.changed = value; },
    });
  });
  const grid = page.getByRole("grid", { name: "Orders" });
  const input = page.getByRole("textbox", { name: "Source", exact: true });
  const active = () => grid.evaluate(view => document.getElementById(view.getAttribute("aria-activedescendant")).textContent);
  const first = () => grid.locator('[aria-rowindex="2"] [role="gridcell"]').first().textContent();

  await t.test("bounded rendering, native scroll extremes and grid keyboard navigation", async () => {
    assert.equal(await grid.getAttribute("aria-rowcount"), "1000001");
    assert.ok(await page.evaluate(() => reads < 40));
    await grid.press("Control+End");
    assert.equal(await active(), "Pending");
    assert.equal(await grid.locator('[aria-rowindex="1000001"]').count(), 1);
    await grid.press("ArrowLeft");
    assert.equal(await active(), "Order 1000000");
    await grid.evaluate(view => { view.scrollTop = 0; });
    await page.waitForSelector('[aria-rowindex="2"]');
    assert.ok(await grid.getByRole("row").count() < 25);
    await page.evaluate(() => gridApi.scrollTo(650000));
    await page.waitForSelector('[aria-rowindex="650002"]');
    await grid.evaluate(view => { view.scrollTop = view.scrollHeight; });
    await page.waitForSelector('[aria-rowindex="1000000"]');
    await grid.press("Control+Home");
    assert.equal(await active(), "1");
    await grid.press("ArrowUp");
    assert.equal(await active(), "ID");
    assert.ok((await grid.ariaSnapshot()).includes("Order 1"));
  });

  await t.test("million-row stable sorting, overlapping filters and source-index edits", async () => {
    await grid.press("Enter");
    await page.waitForSelector('[aria-sort="ascending"]');
    assert.equal(await first(), "1");
    await grid.getByRole("button", { name: /ID/ }).click();
    await page.waitForSelector('[aria-sort="descending"]');
    assert.equal(await first(), "1000000");
    await grid.getByText("Order 1000000", { exact: true }).dblclick();
    const draft = page.getByRole("textbox", { name: "Name, row 1" });
    await draft.fill("<img src=x>");
    await draft.press("Enter");
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    assert.deepEqual(await page.evaluate(() => window.edit), [999999, "name", "<img src=x>"]);
    await page.evaluate(() => Promise.all([gridApi.filter("Pending"), gridApi.filter("<IMG")]));
    assert.equal(await page.evaluate(() => gridApi.rowCount), 1);
    assert.equal(await first(), "1000000");
    assert.equal(await grid.locator("img").count(), 0);
    const filter = page.getByRole("searchbox", { name: "Filter Orders" });
    await filter.fill("no-such-record");
    await page.waitForSelector(".cui-dg-empty:visible");
    assert.equal(await page.evaluate(() => gridApi.rowCount), 0);
    await page.evaluate(() => { gridApi.destroy(); gridApi.destroy(); });
  });

  await t.test("immutable rows, numeric parsing, validation, cancellation and stable ties", async () => {
    await page.evaluate(async () => {
      const rows = Object.freeze([{ id: 3, qty: 1 }, { id: 1, qty: 0 }, { id: 2, qty: 1 }].map(Object.freeze));
      window.gridApi = CapillaryDataGrid(document.querySelector("#grid"), {
        label: "Orders", rows, columns: [
          { key: "id", label: "ID" },
          { key: "qty", label: "Quantity", editable: true,
            parse(text) { if (!/^\d+$/.test(text)) throw new Error("Enter digits"); return Number(text); } },
        ],
      });
      await gridApi.sort("qty", "desc");
    });
    assert.deepEqual(await grid.locator('[data-col="0"]').allTextContents(), ["3", "2", "1"]);
    await grid.press("ArrowRight");
    await grid.press("F2");
    const draft = page.getByRole("textbox", { name: "Quantity, row 1" });
    await draft.fill("no");
    await draft.press("Enter");
    assert.equal(await draft.getAttribute("aria-invalid"), "true");
    assert.equal(await page.getByRole("alert").textContent(), "Enter digits");
    await draft.press("Escape");
    assert.equal(await active(), "1");
    await grid.press("Enter");
    await draft.fill("10");
    await draft.press("Enter");
    assert.equal(await active(), "10");
  });

  await t.test("native editing, syntax, multiline comments, literal find and wrapping", async () => {
    assert.equal(await page.locator(".cui-ce-keyword").first().textContent(), "const");
    assert.equal(await page.locator(".cui-ce-comment").last().textContent(), "continued */");
    assert.ok(await page.locator(".cui-ce-line").count() < 25);
    await input.press("Control+f");
    const find = page.getByRole("searchbox", { name: "Find in Source" });
    assert.ok(await find.evaluate(el => el === document.activeElement));
    await find.fill("GREETING");
    assert.equal(await page.locator(".cui-ce-result").textContent(), "1 of 2");
    await find.press("Shift+Enter");
    assert.equal(await page.locator(".cui-ce-result").textContent(), "2 of 2");
    await find.press("Enter");
    assert.equal(await page.locator(".cui-ce-result").textContent(), "1 of 2");
    await find.press("Escape");
    assert.ok(await input.evaluate(el => el === document.activeElement));
    await input.fill('const name = "<img src=x>";\nconst n = 1.2;');
    assert.equal(await page.evaluate(() => editorApi.getValue()), await page.evaluate(() => changed));
    assert.equal(await page.locator("img").count(), 0);
    assert.equal(await page.evaluate(() => editorApi.find("1.2")), 1);
    assert.equal(await page.evaluate(() => editorApi.find(".*")), 0);
    assert.equal(await page.evaluate(() => editorApi.find("name = \"<img")), 1);
    assert.equal(await page.locator(".cui-ce-line").first().textContent(), 'const name = "<img src=x>";');
  });

  await t.test("minimap, viewport synchronization, narrow layout and lifecycle", async () => {
    await page.evaluate(() => {
      editorApi.find("");
      editorApi.setValue(Array.from({ length: 800 }, (_, i) => "const x" + i + " = " + i + ";").join("\n"));
      CapillaryUI.theme("dark");
    });
    const map = page.getByRole("scrollbar");
    await map.click();
    await page.waitForFunction(() => document.querySelector("textarea").scrollTop > 5000);
    await map.press("End");
    await page.waitForFunction(() => document.querySelector(".cui-ce-ink").textContent.includes("x799"));
    const top = await page.locator(".cui-ce-line").last().evaluate(el => el.getBoundingClientRect().top);
    const numberTop = await page.locator(".cui-ce-number").last().evaluate(el => el.getBoundingClientRect().top);
    assert.ok(Math.abs(top - numberTop) < 1);
    assert.ok(await page.locator(".cui-ce-line").count() < 25);
    await page.setViewportSize({ width: 360, height: 800 });
    assert.equal(await map.count(), 0);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.evaluate(() => {
      gridApi.destroy();
      editorApi.destroy();
      editorApi.destroy();
      window.editorApi = CapillaryCodeEditor(document.querySelector("#editor"), {
        label: "Source", language: "blood", readOnly: true, minimap: false, value: "pub fn start() {}",
      });
    });
    assert.ok(await input.evaluate(el => el.readOnly));
    assert.equal(await page.locator(".cui-ce-keyword").first().textContent(), "pub");
    await page.evaluate(() => editorApi.destroy());
    assert.equal(await page.locator("#editor > *, #grid > *").count(), 0);
  });
  assert.deepEqual(errors, []);
});

uiTest("virtual list reads a window and reaches both ends beyond native height limits", ["virtual-list"], async page => {
  await page.evaluate(() => {
    window.reads = 0;
    window.list = CapillaryVirtualList(document.getElementById("virtual-list"), {
      label: "Jobs", itemCount: 2000000, rowHeight: 40,
      getItem(i) { reads++; return "Job <" + i + ">"; },
      onActivate(item, index) { window.activated = [item, index]; },
    });
  });
  const list = page.getByRole("listbox", { name: "Jobs" });
  assert.ok(await page.evaluate(() => reads < 25));
  await page.evaluate(() => list.scrollTo(100000));
  await list.locator('[aria-posinset="100001"]').click();
  assert.equal(await page.evaluate(() => list.index), 100000);
  await list.press("End");
  await list.press("Enter");
  assert.deepEqual(await page.evaluate(() => activated), ["Job <1999999>", 1999999]);
  assert.equal(await list.locator('[aria-selected=true]').getAttribute("aria-posinset"), "2000000");
  await list.press("ArrowUp");
  assert.equal(await page.evaluate(() => list.index), 1999998);
  await list.evaluate(el => { el.scrollTop = 0; });
  await list.locator('[aria-posinset="1"]').waitFor();
  assert.ok(await list.evaluate(el => el.contains(document.getElementById(el.getAttribute("aria-activedescendant")))));
  await list.press("Home");
  await page.evaluate(() => list.scrollTo(700000));
  await list.locator('[aria-posinset="700001"]').waitFor();
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await list.locator('[aria-posinset="2000000"]').waitFor();
  assert.ok(await list.getByRole("option").count() < 25);
  assert.ok(await page.evaluate(() => reads < 160));
  await page.evaluate(() => list.set({ items: [] }));
  assert.equal(await list.getAttribute("aria-activedescendant"), null);
  await page.evaluate(() => list.set({ items: ["First", "<img>", "Last"] }));
  await list.getByText("<img>").click();
  assert.equal(await page.evaluate(() => list.selected), "<img>");
  assert.equal(await list.locator("img").count(), 0);
  await page.evaluate(() => { list.destroy(); list.destroy(); });
  assert.equal(await list.count(), 0);
});

uiTest("tree and tree table navigate a large branch, preserve selection and report hierarchy",
  ["tree-view", "tree-table"], async page => {
    await page.evaluate(() => {
      const nodes = [{ id: "all", label: "All", children: Array.from({ length: 50000 },
        (_, i) => ({ id: String(i), label: "Job " + i, hours: i })) }];
      const options = { label: "Jobs", nodes, onActivate: node => { window.activated = node.id; } };
      window.trees = [
        CapillaryTreeView(document.getElementById("tree-view"), options),
        CapillaryTreeTable(document.getElementById("tree-table"), {
          ...options, columns: [{ key: "label", label: "Name" }, { key: "hours", label: "Hours" }],
        }),
      ];
    });
    for (const [i, role] of ["tree", "treegrid"].entries()) {
      const tree = page.getByRole(role, { name: "Jobs" });
      const selected = tree.locator("[aria-selected=true]");
      await tree.press("ArrowRight");
      assert.equal(await selected.getAttribute("aria-expanded"), "true");
      await tree.press("ArrowRight");
      assert.equal(await selected.getAttribute("aria-level"), "2");
      await tree.press("End");
      assert.equal(await selected.getAttribute("aria-posinset"), "50000");
      assert.ok(await tree.locator("[aria-level]").count() < 30);
      if (i) {
        assert.equal(await tree.getAttribute("aria-rowcount"), "50002");
        assert.equal(await selected.getByRole("gridcell").last().textContent(), "49999");
      }
      await tree.press("Enter");
      assert.equal(await page.evaluate(() => activated), "49999");
      await tree.press("ArrowLeft");
      await tree.press("ArrowLeft");
      assert.equal(await selected.getAttribute("aria-expanded"), "false");
      assert.equal(await page.evaluate(i => trees[i].select("42"), i), false);
      await tree.press("Enter");
      await page.evaluate(i => {
        trees[i].select("42");
        trees[i].set([{ id: "other", label: "Other" }, { id: "42", label: "New <b>" }]);
      }, i);
      assert.equal(await selected.textContent(), "New <b>");
      await page.evaluate(i => { trees[i].destroy(); trees[i].destroy(); }, i);
      assert.equal(await tree.count(), 0);
    }
  });

uiTest("log viewer bounds retention, filters literal messages and follows the tail", ["log-viewer"], async page => {
  await page.evaluate(() => {
    window.logApi = CapillaryLogViewer(document.getElementById("log-viewer"), {
      label: "Build", maxEntries: 10000,
      entries: Array.from({ length: 100000 }, (_, i) => ({
        message: "Task [" + i + "]", level: i % 2 ? "warn" : "info",
      })),
    });
  });
  const view = page.getByRole("region", { name: "Build" });
  const search = page.getByRole("searchbox");
  const follow = page.getByRole("checkbox", { name: "Tail" });
  await view.getByText(/Task \[99999\]/).waitFor();
  assert.ok(await view.getByRole("listitem").count() < 30);
  await view.press("Home");
  await view.getByText(/Task \[90000\]/).waitFor();
  assert.equal(await follow.isChecked(), false);
  await search.fill("WaRn");
  assert.deepEqual(await page.evaluate(() => [logApi.count, logApi.matchCount]), [10000, 5000]);
  await page.evaluate(() => logApi.append(["<img>", "New message"]));
  await view.getByText(/Task \[90003\]/).waitFor();
  assert.equal(await page.evaluate(() => logApi.matchCount), 4999);
  await search.fill("[90001]");
  assert.equal(await view.getByText("No matching messages").count(), 1);
  await search.press("Escape");
  assert.ok(await view.evaluate(el => el === document.activeElement));
  await view.press("End");
  await view.getByText(/<img>/).waitFor();
  assert.equal(await view.locator("img").count(), 0);
  assert.equal(await follow.isChecked(), true);
  await page.evaluate(() => { for (let i = 0; i < 20000; i++) logApi.append("Line " + i); });
  await view.getByText(/Line 19999/).waitFor();
  assert.equal(await page.evaluate(() => logApi.count), 10000);
  await page.evaluate(() => logApi.append("First line\nSecond line"));
  await view.getByText(/First line ↵ Second line/).waitFor();
  await page.evaluate(() => logApi.clear());
  assert.equal(await view.getByRole("listitem").count(), 0);
  await page.evaluate(() => { logApi.append("Pending"); logApi.destroy(); logApi.destroy(); });
  assert.equal(await view.count(), 0);
});

uiTest("JSON viewer defers property reads and groups large arrays on demand", ["json-viewer"], async page => {
  await page.evaluate(() => {
    window.reads = 0;
    const data = { nested: { get value() { reads++; return "<script>"; } }, items: new Array(1000000).fill(1) };
    window.jsonApi = CapillaryJsonViewer(document.getElementById("json-viewer"), { label: "Payload", value: data });
  });
  const tree = page.getByRole("tree", { name: "Payload" });
  const key = key => page.keyboard.press(key);
  await tree.locator("[tabindex='0']").focus();
  assert.equal(await page.evaluate(() => reads), 0);
  await key("ArrowRight");
  await key("ArrowRight");
  assert.equal(await page.evaluate(() => reads), 1);
  await tree.getByText(/<script>/).waitFor();
  assert.equal(await tree.locator("script").count(), 0);
  await key("ArrowLeft");
  assert.equal(await tree.getByText(/<script>/).count(), 0);
  await key("End");
  await key("Enter");
  assert.ok(await tree.getByRole("treeitem").count() <= 103);
  await key("End");
  await key("ArrowRight");
  await key("End");
  await key("ArrowRight");
  await key("End");
  assert.equal(await tree.locator(":focus").textContent(), "999999: 1");
  assert.ok(await tree.getByRole("treeitem").count() <= 303);
  await page.evaluate(() => jsonApi.collapse());
  assert.equal(await tree.getByRole("treeitem").count(), 1);
  await page.evaluate(() => jsonApi.set(null));
  assert.equal(await tree.textContent(), "$: null");
  await page.evaluate(() => { jsonApi.destroy(); jsonApi.destroy(); });
  assert.equal(await tree.count(), 0);
});

uiTest("line diff aligns insertions, navigates separate edits and bounds comparisons", ["diff-viewer"], async page => {
  await page.evaluate(() => {
    window.diff = CapillaryDiffViewer(document.getElementById("diff-viewer"), {
      label: "Revision", before: "a\nb\nc\nd\n", after: "a\n<img>\nb\nc\ne\n",
    });
  });
  const view = page.getByRole("region", { name: "Revision" });
  const counts = () => page.evaluate(() => [diff.added, diff.removed, diff.changeCount, diff.limited]);
  assert.deepEqual(await counts(), [2, 1, 2, false]);
  assert.deepEqual(await view.locator('[data-kind=add] span:last-child').allTextContents(), ["<img>", "e"]);
  assert.equal(await view.locator("img").count(), 0);
  await view.press("F7");
  assert.equal(await view.locator("[data-current]").getAttribute("data-kind"), "add");
  await view.press("Shift+F7");
  assert.equal(await view.locator("[data-current]").getAttribute("data-kind"), "remove");
  await page.getByRole("button", { name: "Next change" }).click();
  assert.equal(await view.locator("[data-current]").getAttribute("data-kind"), "add");
  await page.evaluate(() => diff.set("x\r\nx\r\n", "x\nx\n"));
  assert.deepEqual(await counts(), [0, 0, 0, false]);
  await page.evaluate(() => diff.set("a", "a\n"));
  assert.deepEqual(await counts(), [1, 1, 1, false]);
  await page.evaluate(() => diff.set("a\n".repeat(9999) + "x", "a\n".repeat(9999) + "y"));
  assert.deepEqual(await counts(), [1, 1, 1, false]);
  assert.ok(await view.locator("*").count() < 25);
  await page.evaluate(() => diff.set("a\n".repeat(2000), "b\n".repeat(2000)));
  assert.deepEqual(await counts(), [0, 0, 0, true]);
  await page.evaluate(() => diff.set("a".repeat(1000001), ""));
  assert.equal(await page.evaluate(() => diff.limited), true);
  await page.evaluate(() => diff.set("", "only\n"));
  assert.deepEqual(await counts(), [1, 0, 1, false]);
  await page.evaluate(() => { diff.destroy(); diff.destroy(); });
  assert.equal(await view.count(), 0);
});
