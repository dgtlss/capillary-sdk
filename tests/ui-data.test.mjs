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
