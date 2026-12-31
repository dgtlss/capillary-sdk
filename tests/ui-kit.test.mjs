import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const components = ["sidebar", "command-palette", "file-explorer", "window-chrome", "chart", "form"];
const source = name => readFileSync(join(root, "ui", name), "utf8");

test("classic components can load offline and use text-safe DOM operations", () => {
  const scope = vm.createContext({});
  for (const name of ["ui", ...components]) {
    const js = source(name + ".js");
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|cssText/);
    assert.doesNotMatch(source(name + ".css"), /@import|url\(/);
    vm.runInContext(js, scope);
  }
  for (const name of ["Sidebar", "CommandPalette", "FileExplorer", "WindowChrome", "Chart", "Form"]) {
    assert.equal(typeof scope["Capillary" + name], "function");
  }
});

// Opt in with a Chrome executable and the two dev dependencies documented in docs/ui.md.
const executablePath = process.env.CAPILLARY_UI_CHROME;
const require = createRequire(join(root, "build/ui-check/package.json"));
async function browserPage(t) {
  const browser = await require("playwright-core").chromium.launch({ executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 960, height: 660 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

test("desktop controls support pointer, keyboard, validation, async errors and teardown",
    { skip: !executablePath }, async t => {
  const page = await browserPage(t);
  await page.setContent(`<!doctype html><html lang="en"><title>Project</title>
    <style>body{margin:0}#space{height:580px}#files{height:100%}main{padding:16px}#stream{height:150px}</style>
    <header id="chrome"></header>
    <div id="space"><aside><div id="files"></div></aside><main>
    <div id="launch"></div><div id="stream"></div><div id="profile"></div>
    </main></div></html>`);
  for (const name of ["ui", ...components]) {
    await page.addStyleTag({ path: join(root, "ui", name + ".css") });
    await page.addScriptTag({ path: join(root, "ui", name + ".js") });
  }
  await page.evaluate(() => {
    CapillaryUI.theme("light");
    const get = id => document.getElementById(id);
    const log = window.actions = [];
    window.capillary = { window: {
      minimize() { log.push("min"); }, zoom() { log.push("zoom"); },
      close() { throw Error("Window access denied"); }, setTitle(text) { log.push(text); },
    } };
    const sidebar = CapillarySidebar(get("space"), { label: "Folders", size: 230 });
    window.kit = {
      sidebar,
      files: CapillaryFileExplorer(get("files"), {
        nodes: [{ id: "root", label: "Project", children: Array.from({ length: 100000 }, (_, index) =>
          ({ id: String(index), label: "Record " + index + ".json" })) }],
        onActivate(node) { log.push(node.id); },
      }),
      chrome: CapillaryWindowChrome(get("chrome"), { title: "Workspace" }),
      commands: CapillaryCommandPalette(get("launch"), {
        commands: [{ label: "Hide folders", keywords: "panel", run: sidebar.collapse },
          { label: "Show folders", run: sidebar.expand }],
      }),
      chart: CapillaryChart(get("stream"), { label: "Throughput", capacity: 10, format: n => n + " MB/s" }),
      form: CapillaryForm(get("profile"), {
        title: "Account",
        fields: [{ name: "email", type: "email", label: "Email", required: true, autocomplete: "email",
          validate: text => text.endsWith("@example.com") ? "" : "Use your work email" },
          { name: "mode", label: "Mode", options: ["Read", "Write"], value: "Write" }],
        async onSubmit(values) {
          log.push([values.email, values.mode]);
          if (values.email.startsWith("fail")) throw Error("Offline");
          await new Promise(resolve => { window.finish = resolve; });
        },
      }),
    };
    for (let i = 0; i < 10000; i++) kit.chart.append({ label: String(i), value: i % 145 });
  });
  const tree = page.getByRole("tree");
  await tree.press("ArrowRight");
  await page.setViewportSize({ width: 390, height: 720 });
  await page.evaluate(() => { CapillaryUI.theme("dark"); kit.sidebar.collapse(); });
  await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
  await page.setViewportSize({ width: 960, height: 660 });
  await page.evaluate(() => { CapillaryUI.theme("light"); kit.sidebar.expand(); });
  await page.waitForFunction(() => document.querySelector("aside").offsetWidth === 230);
  await tree.press("End");
  await tree.press("Enter");
  assert.equal(await page.evaluate(() => actions.at(-1)), "99999");
  assert.ok(await page.getByRole("treeitem").count() < 35);
  const divider = page.getByRole("separator");
  const box = await divider.boundingBox();
  await page.mouse.move(box.x + 3, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 63, box.y + 12);
  await page.mouse.up();
  assert.equal(await divider.getAttribute("aria-valuenow"), "290");
  await divider.press("ArrowLeft");
  assert.equal(await divider.getAttribute("aria-valuenow"), "280");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Commands" });
  await search.fill("panel");
  await search.press("Enter");
  assert.ok(await tree.isHidden());
  await page.getByRole("button", { name: "Folders", exact: true }).click();
  assert.equal((await tree.boundingBox()).width, 280);
  const slider = page.getByRole("slider");
  await slider.waitFor();
  assert.equal(await slider.getAttribute("aria-valuemax"), "10");
  await page.getByRole("button", { name: "Pause Throughput" }).click();
  await page.evaluate(() => kit.chart.append({ label: "now", value: -3 }));
  await slider.press("Home");
  assert.match(await slider.getAttribute("aria-valuetext"), /^9990 ·/);
  await page.getByRole("button", { name: "Resume Throughput" }).click();
  assert.equal(await slider.getAttribute("aria-valuetext"), "now · -3 MB/s");
  await page.getByRole("button", { name: "Minimize" }).click();
  await page.getByRole("button", { name: "Zoom or restore" }).click();
  await page.evaluate(() => kit.chrome.setTitle("<Project>"));
  assert.deepEqual(await page.evaluate(() => actions.slice(-3)), ["min", "zoom", "<Project>"]);
  await page.getByRole("button", { name: "Close window" }).click();
  assert.equal(await page.locator("#chrome [role=alert]").textContent(), "Window access denied");
  const email = page.getByLabel("Email", { exact: false });
  const submit = page.getByRole("button", { name: "Save", exact: true });
  await submit.click();
  assert.ok(await email.evaluate(node => node === document.activeElement && node.getAttribute("aria-invalid") === "true"));
  await email.fill("me@invalid.com");
  await submit.click();
  assert.equal(await email.evaluate(node => document.getElementById(node.getAttribute("aria-describedby")).textContent),
    "Use your work email");
  await email.fill("fail@example.com");
  await submit.click();
  assert.equal(await page.locator("#profile [role=alert]").textContent(), "Offline");
  await email.fill("me@example.com");
  await submit.click();
  assert.ok(await submit.isDisabled());
  assert.equal(await page.evaluate(() => kit.form.submit()), false);
  await page.evaluate(() => finish());
  assert.equal(await page.getByRole("status").textContent(), "Saved");
  assert.deepEqual(await page.evaluate(() => actions.at(-1)), ["me@example.com", "Write"]);
  await page.evaluate(() => kit.form.reset());
  assert.equal(await email.inputValue(), "");
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const violations = await page.evaluate(async () => (await axe.run(document, {
    runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
  })).violations.map(v => [v.id, v.nodes.map(node => node.target)]));
  assert.deepEqual(violations, []);
  await page.evaluate(() => {
    kit.chart.append({ label: "Pending", value: 2 });
    for (const control of Object.values(kit)) control.destroy();
  });
  await page.keyboard.press("Control+k");
  assert.equal(await page.locator("dialog, .cui-divider, .cui-form, .cui-plot, .cui-row").count(), 0);
  assert.equal(await page.locator("#space > *").count(), 2);
});

const apps = {
  vanilla: `
    const control = CapillaryCommandPalette(document.querySelector("main"), options);
    window.unmount = () => control.destroy();`,
  react: `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { useCapillary } from "./capillary-ui/react.js";
    function Commands() {
      const ref = useCapillary(CapillaryCommandPalette, options);
      return <div ref={ref}/>;
    }
    const app = createRoot(document.querySelector("main"));
    app.render(<Commands/>);
    window.unmount = () => app.unmount();`,
  vue: `
    import { createApp, h } from "vue";
    import { useCapillary } from "./capillary-ui/vue.js";
    const app = createApp({ setup() {
      const ref = useCapillary(CapillaryCommandPalette, options);
      return () => h("div", {ref});
    }});
    app.mount("main");
    window.unmount = () => app.unmount();`,
  svelte: `
    import { mount, unmount } from "svelte";
    import Commands from "./Commands.svelte";
    const app = mount(Commands, {target: document.querySelector("main"), props: {options}});
    window.unmount = () => unmount(app);`,
  solid: `
    import { render } from "solid-js/web";
    import { useCapillary } from "./capillary-ui/solid.js";
    function Commands() {
      let host;
      useCapillary(() => host, CapillaryCommandPalette, options);
      return <div ref={host}/>;
    }
    window.unmount = render(() => <Commands/>, document.querySelector("main"));`,
};

test("real Vite builds mount, execute and dispose the command palette in all five starters",
    { skip: !executablePath || !process.env.CAPILLARY_UI_VITE }, async t => {
  const page = await browserPage(t);
  const folder = mkdtempSync(join(root, "build/ui-check/starters-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const [framework, code] of Object.entries(apps)) {
    await t.test(framework, async () => {
      const cwd = join(folder, framework);
      const cli = (...args) => execFileSync("python3", [join(root, "capillary"), ...args]);
      cli("new", cwd, "--template", framework);
      cli("ui", "add", "command-palette", "--project", cwd);
      const entry = ["solid", "react"].includes(framework) ? "main.jsx" : "main.js";
      writeFileSync(join(cwd, "ui", entry), `
        import "./capillary-ui/ui.css";
        import "./capillary-ui/ui.js";
        import "./capillary-ui/command-palette.css";
        import "./capillary-ui/command-palette.js";
        CapillaryUI.theme();
        const options = {commands: [{label: "Save draft", run() { window.saved = true; }}]};
        ${code}`);
      if (framework === "svelte") writeFileSync(join(cwd, "ui/Commands.svelte"), `
        <script>
          import { attachCapillary } from "./capillary-ui/svelte.js";
          let {options} = $props();
        </script>
        <div {@attach attachCapillary(CapillaryCommandPalette, options)}></div>`);
      const npm = (...args) => execFileSync("npm", args, { cwd, shell: process.platform === "win32" });
      npm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
      npm("run", "build");
      const origin = "https://" + framework + ".test";
      await page.route(origin + "/**", route => {
        const path = new URL(route.request().url()).pathname;
        if (!/^\/(index\.html|assets\/[\w.-]+)$/.test(path)) return route.abort();
        return route.fulfill({ path: join(cwd, "web", path) });
      });
      await page.goto(origin + "/index.html");
      await page.locator(".cui-launcher").click();
      await page.getByRole("option", { name: "Save draft" }).click();
      assert.ok(await page.evaluate(() => window.saved));
      await page.evaluate(() => window.unmount());
      await page.keyboard.press("Control+k");
      assert.equal(await page.locator(".cui-launcher, dialog[open]").count(), 0);
    });
  }
});
