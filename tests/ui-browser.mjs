import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

const require = createRequire(new URL("../build/ui-check/package.json", import.meta.url));
const executablePath = process.env.CAPILLARY_UI_CHROME;

export function uiTest(title, names, run) {
  test(title, { skip: !executablePath }, async t => {
    const browser = await require("playwright-core").chromium.launch({ executablePath });
    const errors = [];
    t.after(async () => {
      await browser.close();
      assert.deepEqual(errors, []);
    });
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    await page.setContent(`<!doctype html><html lang="en"><title>Capillary UI</title><main>
      ${names.map(name => `<div id="${name}"></div>`).join("")}
      </main></html>`);
    for (const name of ["ui", ...names]) {
      const base = fileURLToPath(new URL("../ui/" + name, import.meta.url));
      await page.addStyleTag({ path: base + ".css" });
      await page.addScriptTag({ path: base + ".js" });
    }
    await page.evaluate(() => CapillaryUI.theme("light"));
    await run(page);
  });
}
