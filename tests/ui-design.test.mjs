import assert from "node:assert/strict";
import {uiTest} from "./ui-browser.mjs";

uiTest("theme density, contrast, scoped reset and portable CSS", ["button"], async page => {
  await page.addScriptTag({ path: "ui/design.js" });
  const result = await page.evaluate(() => {
    const root = document.querySelector("main");
    root.style.setProperty("--cui-radius", "3px");
    const options = {mode:"light", density:"comfortable", accent:"#ffffff", platform:"macos", radius:12};
    CapillaryTheme.apply(options, root);
    const button = CapillaryButton(document.querySelector("#button"), { label:"Save", variant:"primary" });
    const read = () => ["backgroundColor","borderRadius","minHeight"].map(key => getComputedStyle(button.element)[key]);
    const light = read();
    CapillaryTheme.apply({...options, mode:"dark"}, root);
    const dark = read();
    const exported = CapillaryTheme.css(options);
    CapillaryTheme.reset(root);
    const reset = read();
    const style = document.createElement("style");
    style.textContent = exported;
    document.head.append(style);
    return {light, dark, reset, exported: read()};
  });
  assert.deepEqual(result.light.slice(1), ["12px", "34px"]);
  assert.notEqual(result.light[0], result.dark[0]);
  assert.equal(result.reset[1], "3px");
  assert.equal(result.exported[0], result.dark[0]);
  await assert.rejects(page.evaluate(() => CapillaryTheme.css({accent:"red; display:none"})), /rrggbb/);
});

uiTest("line terminal bounds output, preserves text and history and drops late writes", ["terminal"], async page => {
  await page.evaluate(() => {
    window.term = CapillaryTerminal(document.querySelector("#terminal"), {
      label:"Console", capacity:3, onSubmit:(command, write) => write(command + "\n"),
    });
    for (let i=0; i<10000; i++) term.write(i + "\n");
    term.write("a");
    term.write("b\r\n");
  });
  const output = page.getByRole("log");
  await page.waitForFunction(() => document.querySelector("pre").textContent.endsWith("ab"));
  assert.equal(await output.textContent(), "9998\n9999\nab");
  const input = page.getByRole("textbox");
  await input.fill("<b>x</b>");
  await input.press("Enter");
  await input.fill("pending");
  await input.press("ArrowUp");
  assert.equal(await input.inputValue(), "<b>x</b>");
  await input.press("ArrowDown");
  assert.equal(await input.inputValue(), "pending");
  assert.equal(await output.locator("b").count(), 0);
  await input.press("Control+l");
  assert.equal(await output.textContent(), "");
  await page.evaluate(() => { term.destroy(); term.write("late"); });
  assert.equal(await output.count(), 0);
});
