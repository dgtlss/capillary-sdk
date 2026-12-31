import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { uiTest } from "./ui-browser.mjs";

const ui = new URL("../ui/", import.meta.url);
const read = filename => readFileSync(new URL(filename, ui), "utf8");
const examples = readdirSync(new URL("examples/", ui)).filter(name => name.endsWith(".json"))
  .flatMap(name => JSON.parse(read("examples/" + name)));
const names = examples.map(item => item.id);
const factory = id => "Capillary" + id.split("-").map(word => word[0].toUpperCase() + word.slice(1)).join("");

test("catalogue examples have matching offline scripts, styles and declarations", () => {
  const scope = vm.createContext({});
  assert.equal(new Set(names).size, names.length);
  assert.equal(names.length, 66);
  for (const id of ["ui", "design", ...names]) {
    const js = read(id + ".js");
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|cssText|^import\s/);
    vm.runInContext(js, scope, { filename: id + ".js" });
    if (id === "ui" || id === "design") continue;
    assert.doesNotMatch(read(id + ".css"), /@import|url\(/);
    assert.equal(typeof scope[factory(id)], "function", id);
    assert.ok(read(id + ".d.ts").includes("declare function " + factory(id)), id);
  }
});

uiTest("catalogue controls coexist, reflow and dispose together", names, async page => {
  const require = createRequire(new URL("../build/ui-check/package.json", import.meta.url));
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const mounts = examples.map(item => {
    const ready = item.ready ? "(" + item.ready + ")(control);" : "";
    return `{
      const control = ${factory(item.id)}(document.getElementById("${item.id}"), ${item.options});
      ${ready}
      window.controls.push(control);
    }`;
  });
  await page.addScriptTag({ content: "window.controls = [];\n" + mounts.join("\n") });
  assert.equal(await page.evaluate(() => controls.length), names.length);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => CapillaryUI.theme(theme), theme);
    await page.setViewportSize({width:theme === "light" ? 1024 : 320, height:760});
    const issues = await page.evaluate(async () => {
      const report = await axe.run(document, { runOnly:["wcag2a","wcag2aa","wcag21a","wcag21aa"] });
      return report.violations.map(issue => [issue.id, issue.nodes.map(node => node.target)]);
    });
    assert.deepEqual(issues, []);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.evaluate(() => { for (const control of controls) control.destroy(); });
  assert.equal(await page.locator("main > div > *").count(), 0);
});
