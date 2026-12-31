import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../renderer/hot.js", import.meta.url), "utf8");

function load() {
  const metadata = { window: "example" };
  const state = { reloads: 0, links: [], overlays: [] };
  const location = new URL("capillary://app/nested/index.html");
  location.reload = () => state.reloads++;
  const document = {
    querySelectorAll() { return state.links; },
    documentElement: { append(panel) { state.overlays.push(panel); } },
    createElement() {
      return {
        style: {}, setAttribute() {},
        attachShadow() { return { append: (...children) => { this.children = children; } }; },
        remove() { state.overlays.splice(state.overlays.indexOf(this), 1); },
      };
    },
  };
  const webview = { addEventListener(_, receive) { state.receive = data => receive({ data }); } };
  const context = { location, URL, document, chrome: { webview }, console: { error() {} } };
  vm.runInNewContext(source, context)(metadata);
  state.hot = metadata.hot;
  state.send = (id, files) => context.__capillaryReload(JSON.stringify({ id, files }));
  return state;
}

test("accept is local to this window and removing an old handler restores reload", async () => {
  const page = load();
  assert.ok(Object.isFrozen(page.hot));
  for (const path of ["https://app/foo.js", "capillary://other/foo.js", "data:text/javascript,x.js",
                      "capillary://user@app/foo.js", "style.css"]) {
    assert.throws(() => page.hot.accept(path, () => {}), /local JavaScript/);
  }
  const off = page.hot.accept("./part.mjs", () => {});
  off();
  off();
  await page.send(1, ["nested/part.mjs"]);
  assert.equal(page.reloads, 1);
});

test("a sheet stays active until its replacement loads and survives a failed swap", async () => {
  const page = load();
  let loaded = false;
  let removed = 0;
  page.links.push({
    href: "capillary://app/styles/base%20theme.css?language=en#theme",
    cloneNode() { return { remove() { removed++; } }; },
    after(next) {
      assert.equal(removed, 0);
      assert.equal(next.href, "capillary://app/styles/base%20theme.css?language=en&__capillary=1#theme");
      next.onload({ type: "load" });
    },
    remove() { loaded = true; },
  });
  const files = ["styles/base theme.css"];
  await page.send(1, files);
  assert.equal(loaded, true);
  page.links[0].after = next => next.onerror({ type: "error" });
  page.links[0].remove = () => assert.fail("Removed the last working stylesheet");
  await page.send(2, files);
  assert.equal(removed, 1);
  assert.equal(page.overlays.length, 1);
  assert.equal(page.reloads, 0);
});

test("mixed edits and missed updates reload without partial changes", async () => {
  const page = load();
  let cloned = 0;
  page.links.push({ href: "capillary://app/a.css", cloneNode() { cloned++; } });
  await page.send(1, ["a.css", "index.html"]);
  await page.send(1, ["a.css"]);
  await page.send(3, ["a.css"]);
  assert.equal(cloned, 0);
  assert.equal(page.reloads, 2);
});

test("WebView2 receives rebuild errors as text and ignores unrelated replies", async () => {
  const page = load();
  const error = '<img src=x onerror="alert(1)">';
  page.receive({ id: 1, reply: "ok" });
  page.receive({ hot: JSON.stringify({ id: 1, error }) });
  await page.send(1, []); // wait for the queue and verify duplicate IDs are ignored
  assert.equal(page.reloads, 0);
  const [dismiss, heading, detail] = page.overlays[0].children;
  assert.match(heading.textContent, /Rebuild failed/);
  assert.equal(detail.textContent, error);
  dismiss.onclick();
  assert.equal(page.overlays.length, 0);
});
