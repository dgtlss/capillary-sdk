import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { uiTest } from "./ui-browser.mjs";

const icons = new URL("../ui/icons/", import.meta.url);
const svg = name => readFileSync(new URL(name, icons), "utf8");

uiTest("input group keeps affixes outside form data and supports keyboard actions", ["input-group"], async page => {
  await page.evaluate(() => {
    const host = document.getElementById("input-group");
    const form = document.createElement("form");
    host.before(form);
    form.append(host);
    window.changes = [];
    window.report = CapillaryInputGroup(host, {
      label: "Export file", name: "report", value: "weekly", prefix: "reports/", suffix: ".csv",
      onChange(value) { changes.push(value); },
      actions: [
        { label: "Archive", disabled: true, run() { throw Error("Disabled action ran"); } },
        { label: "Copy", run(value, control) { control.set(value + "-copy"); control.focus(); } },
      ],
    });
  });
  const input = page.getByRole("textbox", { name: "Export file" });
  await page.getByText("Export file").click();
  assert.ok(await input.evaluate(node => node === document.activeElement));
  assert.equal(await input.evaluate(node => node.ariaDescribedByElements.map(el => el.textContent).join(" ")), "reports/ .csv");
  await input.fill("daily");
  await input.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Copy");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => [
    report.element === document.activeElement, report.value, new FormData(report.element.form).get("report"), changes,
  ]), [true, "daily-copy", "daily-copy", ["daily"]]);
  await page.evaluate(() => { report.element.form.reset(); report.setDisabled(true); });
  assert.equal(await input.inputValue(), "weekly");
  assert.equal(await page.locator(":is(input,button):enabled").count(), 0);
  await page.evaluate(() => report.setDisabled(false));
  assert.ok(await page.getByRole("button", { name: "Archive" }).isDisabled());
  assert.ok(await page.getByRole("button", { name: "Copy" }).isEnabled());

  assert.deepEqual(await page.evaluate(() => {
    const button = document.querySelector("button:enabled");
    report.destroy();
    report.element.dispatchEvent(new Event("input"));
    button.click();
    return [report.value, changes, document.getElementById("input-group").childElementCount];
  }), ["weekly", ["daily"], 0]);
});

uiTest("input group composes inline nodes and literal text at narrow widths", ["input-group", "icon"], async page => {
  await page.setViewportSize({ width: 210, height: 500 });
  await page.evaluate(() => {
    const prefix = document.createElement("span");
    CapillaryIcon(prefix, { path: "M4 12h16", size: 16 });
    const host = document.getElementById("input-group");
    host.dir = "rtl";
    CapillaryInputGroup(host, {
      label: "Search", prefix, type: "search", suffix: "<img onerror=bad()>",
      actions: [{ label: "Clear search filters", run(_, control) { control.set(""); } }],
    });
  });
  assert.equal(await page.locator(".cui-input-group .cui-icon").count(), 1);
  assert.equal(await page.locator("img").count(), 0);
  assert.equal(await page.locator(".cui-input-group-suffix").textContent(), "<img onerror=bad()>");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const field = page.getByRole("searchbox", { name: "Search" });
  await field.fill("budget");
  await page.getByRole("button").click();
  assert.equal(await field.inputValue(), "");
});

uiTest("icons update accessible names, isolate SVG images and reject unsafe sources", ["icon"], async page => {
  await page.evaluate(() => {
    window.glyph = CapillaryIcon(document.getElementById("icon"), {
      label: "Add <item>", path: "M4 12h16M12 4v16", size: 32,
    });
  });
  const image = page.getByRole("img", { name: "Add <item>" });
  assert.equal((await image.boundingBox()).width, 32);
  assert.equal(await image.locator("path").count(), 1);
  assert.ok(await page.evaluate(() => {
    const bad = [
      { src: "javascript:alert(1)" }, { src: "https://other.invalid/test.svg" },
      { src: "data:text/html,<svg />" }, { path: "<script>" }, { path: "M0 0", size: 0 },
      { src: "a.svg", path: "M1 1" }, {},
    ];
    return bad.every(options => {
      try { glyph.set(options); return false; } catch { return true; }
    });
  }));
  assert.equal(await image.locator("path").count(), 1);
  await page.evaluate(async () => {
    const markup = '<svg xmlns="http://www.w3.org/2000/svg"><script>window.bad = true</script><circle r="8"/></svg>';
    glyph.set({ src: "data:image/svg+xml," + encodeURIComponent(markup) });
    const picture = glyph.element.querySelector("image");
    await new Promise((resolve, reject) => {
      picture.onload = resolve;
      picture.onerror = () => reject(Error("Failed to decode SVG image"));
    });
  });
  assert.equal(await page.getByRole("img").count(), 0);
  assert.equal(await page.locator(".cui-icon").getAttribute("aria-hidden"), "true");
  assert.equal(await page.locator(".cui-icon script").count(), 0);
  assert.equal(await page.evaluate(() => window.bad), undefined);
  await page.evaluate(() => glyph.set({ label: "Go", path: "M3 12h18" }));
  assert.equal(await page.getByRole("img", { name: "Go" }).count(), 1);
  await page.evaluate(() => glyph.destroy());
  assert.equal(await page.locator("#icon > *").count(), 0);
});

uiTest("individual icon files are self-contained 24 by 24 line drawings", ["icon"], async page => {
  const files = readdirSync(icons).filter(name => name.endsWith(".svg"));
  assert.ok(files.length >= 36);
  assert.ok(files.includes("search.svg"));
  const invalid = await page.evaluate(entries => {
    const host = document.getElementById("icon");
    return entries.flatMap(([name, text]) => {
      const root = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
      if (root.localName !== "svg" || root.getAttribute("viewBox") !== "0 0 24 24" ||
          root.getAttribute("stroke") !== "currentColor" || root.getAttribute("fill") !== "none" ||
          root.querySelector(":not(path)") || root.querySelector("[href]")) return [name];
      const icon = CapillaryIcon(host, { path: root.querySelector("path").getAttribute("d") });
      const { x, y, width, height } = icon.element.getBBox();
      icon.destroy();
      return width + height > 0 && x >= 0 && y >= 0 && x + width <= 24 && y + height <= 24 ? [] : [name];
    });
  }, files.map(name => [name, svg(name)]));
  assert.deepEqual(invalid, []);
});

uiTest("icon resolves packaged SVG files under the app's image policy", ["icon"], async page => {
  // Supply a document URL for relative imports without starting a server.
  const origin = "https://capillary.invalid/";
  const file = "capillary-ui/icons/search.svg";
  await page.route("**/*", route => {
    const url = route.request().url();
    if (url === origin) return route.fulfill({
      contentType: "text/html",
      headers: { "Content-Security-Policy": "default-src 'none'; script-src 'self'; img-src 'self' data:" },
      body: '<!doctype html><title>Search</title><main></main><script src="icon.js"></script>',
    });
    if (url === origin + "icon.js") return route.fulfill({
      contentType: "text/javascript", body: readFileSync(new URL("../ui/icon.js", import.meta.url), "utf8"),
    });
    if (url === origin + file) return route.fulfill({ contentType: "image/svg+xml", body: svg("search.svg") });
    return route.abort();
  });
  await page.goto(origin);
  const loaded = await page.evaluate(src => new Promise((resolve, reject) => {
    const glyph = CapillaryIcon(document.querySelector("main"), { src, label: "Search" });
    const picture = glyph.element.querySelector("image");
    picture.onload = () => resolve(picture.getAttribute("href"));
    picture.onerror = () => reject(Error("Failed to load packaged SVG"));
  }), file);
  assert.equal(loaded, origin + file);
  assert.equal(await page.getByRole("img", { name: "Search" }).count(), 1);
});
