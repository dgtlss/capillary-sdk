import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const basics = ["button", "input", "textarea", "select", "label", "checkbox", "switch",
  "radio-group", "slider", "table", "list", "badge"];
const workspace = ["tabs", "toolbar", "context-menu", "combobox", "color-picker", "property-inspector",
  "notifications", "task-list"];
const components = ["sidebar", "command-palette", "file-explorer", "window-chrome", "chart", "form", ...workspace, ...basics];
const source = name => readFileSync(join(root, "ui", name), "utf8");

test("classic components can load offline and use text-safe DOM operations", () => {
  const scope = vm.createContext({});
  for (const name of ["ui", "field", ...components]) {
    const js = source(name + ".js");
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|cssText/);
    assert.doesNotMatch(source(name + ".css"), /@import|url\(/);
    vm.runInContext(js, scope);
  }
  for (const name of components) {
    const factory = "Capillary" + name.split("-").map(word => word[0].toUpperCase() + word.slice(1)).join("");
    assert.equal(typeof scope[factory], "function");
    assert.ok(source(name + ".d.ts").includes("declare function " + factory));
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
  for (const name of ["ui", "field", ...components]) {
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

test("workspace controls keep drafts, validate edits and release focus, listeners and timers",
    { skip: !executablePath }, async t => {
  const page = await browserPage(t);
  const html = `<!doctype html><html lang="en"><title>Workspace</title>
    ${["ui", ...workspace].map(name =>
      `<link rel="stylesheet" href="/${name}.css"><script defer src="/${name}.js"></script>`).join("")}
    <main>${workspace.map(name => `<div id="${name}"></div>`).join("")}</main></html>`;
  await page.route("https://kit.test/**", route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (!file) return route.fulfill({ contentType: "text/html", body: html,
      headers: { "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'" } });
    return route.fulfill({ path: join(root, "ui", file) });
  });
  await page.goto("https://kit.test/");
  await page.evaluate(() => {
    const host = id => document.getElementById(id);
    CapillaryUI.theme("light");
    const draft = document.createElement("textarea");
    draft.setAttribute("aria-label", "Draft");
    const actions = window.actions = [];
    window.kit = {
      tabs: CapillaryTabs(host("tabs"), { label: "Project", items: [
        { id: "a", label: "Notes", content: draft },
        { id: "b", label: "Log", content: "<img>", closable: true },
      ] }),
      bar: CapillaryToolbar(host("toolbar"), { label: "View", items: [
        { id: "wrap", label: "Wrap", pressed: false, run: on => actions.push(on) },
        { id: "off", label: "Unavailable", disabled: true },
        { id: "save", label: "Save" },
      ] }),
      menu: CapillaryContextMenu(host("context-menu"), { label: "Actions", target: draft, items: [
        { label: "Copy", run: () => actions.push("copy") },
        { label: "Delete", disabled: true, run: () => actions.push("delete") },
      ] }),
      combo: CapillaryCombobox(host("combobox"), { label: "City", items: [
        { id: "1", label: "Paris", keywords: "CDG" }, { id: "2", label: "Oslo", disabled: true },
      ] }),
      color: CapillaryColorPicker(host("color-picker"), { label: "Ink", value: "#00FF22", presets: ["#222222"] }),
      panel: CapillaryPropertyInspector(host("property-inspector"), { label: "Layout", groups: [
        { label: "Card", fields: [
          { name: "size", type: "number", label: "Size", value: 4, min: 1, max: 8 },
          { name: "fill", type: "checkbox", label: "Fill", value: false },
        ] },
      ] }),
      tasks: CapillaryTaskList(host("task-list"), { label: "Tasks", onCancel: id => actions.push(id) }),
      notices: CapillaryNotifications(host("notifications"), { label: "Inbox", limit: 2 }),
    };
    kit.tasks.upsert({ id: "job", label: "Export", state: "running" });
    kit.notices.show({ message: "Hello <img>" });
  });
  const role = (role, name) => page.getByRole(role, { name, exact: true });
  const draft = page.getByLabel("Draft");
  await draft.fill("unsaved");
  await role("tab", "Notes").press("ArrowRight");
  assert.equal(await page.getByRole("tabpanel").textContent(), "<img>");
  await page.keyboard.press("Delete");
  assert.equal(await draft.inputValue(), "unsaved");
  assert.equal(await page.locator("img").count(), 0);
  assert.equal(await page.evaluate(() => kit.tabs.close("a")), false);
  await role("button", "Wrap").press("Space");
  await page.keyboard.press("ArrowRight");
  assert.ok(await role("button", "Save").evaluate(el => el === document.activeElement));
  await draft.press("Shift+F10");
  await role("menuitem", "Copy").waitFor();
  await page.keyboard.press("Enter");
  assert.ok(await draft.evaluate(el => el === document.activeElement));
  const combo = page.getByRole("combobox");
  await combo.fill("cdg");
  await combo.press("Enter");
  assert.equal(await combo.inputValue(), "Paris");
  await combo.fill("unlisted");
  await combo.press("Escape");
  assert.equal(await combo.inputValue(), "Paris");
  assert.equal(await page.evaluate(() => kit.combo.select("2")), false);
  await page.getByLabel("Red", { exact: true }).fill("127");
  assert.equal(await page.evaluate(() => kit.color.value), "#7fff22");
  await page.getByLabel("Hex").fill("#oops");
  await page.keyboard.press("Escape");
  assert.equal(await page.getByLabel("Hex").inputValue(), "#7fff22");
  await page.getByLabel("Size").fill("55");
  assert.equal(await page.evaluate(() => kit.panel.values.size), 4);
  await page.getByLabel("Size").fill("6");
  await page.getByLabel("Fill").check();
  assert.deepEqual(await page.evaluate(() => kit.panel.values), { size: 6, fill: true });
  await page.evaluate(() => kit.panel.reset());
  assert.deepEqual(await page.evaluate(() => kit.panel.values), { size: 4, fill: false });
  const cancel = role("button", "Cancel Export");
  await cancel.focus();
  await page.evaluate(() => kit.tasks.upsert({ id: "job", label: "Export", state: "running", progress: 0.5 }));
  assert.ok(await cancel.evaluate(el => el === document.activeElement));
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => actions), [true, "copy", "job"]);
  await page.evaluate(() => {
    kit.notices.show({ message: "Complete", kind: "success" });
    kit.notices.show({ message: "Review", action: { label: "Undo", run: () => actions.push("undo") } });
  });
  assert.equal(await page.locator(".cui-notification").count(), 2);
  await role("button", "Undo").click();
  assert.equal(await page.evaluate(() => actions.at(-1)), "undo");
  await page.evaluate(() => kit.tabs.add({ id: "new", label: "New", closable: true, content: "Draft" }));
  await page.evaluate(readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"));
  await page.setViewportSize({ width: 261, height: 750 });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => CapillaryUI.theme(theme), theme);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const violations = await page.evaluate(async () => (await axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    })).violations.map(v => [v.id, v.nodes.map(node => node.target)]));
    assert.deepEqual(violations, []);
  }
  await page.clock.install();
  await page.evaluate(() => kit.notices.show({ message: "Brief", duration: 2000 }));
  const dismiss = role("button", "Dismiss Brief");
  await dismiss.focus();
  await page.clock.fastForward(3000);
  assert.ok(await dismiss.isVisible());
  await page.mouse.move(0, 0);
  await role("tab", "Notes").click();
  await draft.focus();
  await page.clock.fastForward(3000);
  assert.equal(await dismiss.count(), 0);
  await page.evaluate(() => {
    kit.notices.show({ message: "Next", duration: 2000 });
    kit.menu.open();
    for (const control of Object.values(kit)) control.destroy();
  });
  assert.equal(await page.locator("main > div > *").count(), 0);
});

test("basic controls compose in native forms and support sorting, selection and teardown",
    { skip: !executablePath }, async t => {
  const page = await browserPage(t);
  await page.setViewportSize({ width: 280, height: 800 });
  await page.setContent(`<!doctype html><html lang="en"><title>Export</title><main><h1>Export</h1>
    <form>${basics.map(id => `<div id="${id}"></div>`).join("")}
    <input id="file" maxlength="12"></form><div id="static"></div></main></html>`);
  for (const name of ["ui", "field", ...basics]) {
    await page.addStyleTag({ content: source(name + ".css") });
    await page.addScriptTag({ content: source(name + ".js") });
  }
  await page.evaluate(() => {
    CapillaryUI.theme("light");
    const host = id => document.getElementById(id);
    const onChange = value => window.changes.push(value);
    window.changes = [];
    window.kit = {
      title: CapillaryInput(host("input"), { name: "title", label: "Title", required: true, hint: "Print heading",
        validate: value => value.trim().length < 3 ? "Too short" : "", onChange }),
      notes: CapillaryTextarea(host("textarea"), { name: "notes", label: "Note", value: "Draft", onChange }),
      paper: CapillarySelect(host("select"), { name: "paper", label: "Paper", required: true,
        placeholder: "Choose size", items: ["A4", { value: "a5", label: "Small" }], onChange }),
      label: CapillaryLabel(host("label"), { text: "File", htmlFor: "file" }),
      check: CapillaryCheckbox(host("checkbox"), { label: "Include", name: "include", required: true, onChange }),
      toggle: CapillarySwitch(host("switch"), { label: "Autosave", checked: true, name: "autosave", onChange }),
      layout: CapillaryRadioGroup(host("radio-group"), { label: "Layout", name: "layout", value: "p", onChange,
        items: [{ value: "p", label: "Portrait" }, { value: "x", label: "Custom", disabled: true },
          { value: "l", label: "Landscape" }] }),
      size: CapillarySlider(host("slider"), { label: "Size", min: 8, max: 24, step: 2, value: 12, name: "size", onChange }),
      save: CapillaryButton(host("button"), { label: "Save", type: "submit", busyLabel: "Saving", variant: "primary" }),
      status: CapillaryBadge(host("badge"), { text: "Draft" }),
      table: CapillaryTable(host("table"), { label: "Queue",
        columns: [{ key: "file", label: "File" }, { key: "pages", label: "Pages", sortable: true,
          format: value => value + " pp" }],
        rows: [{ file: "Notes", pages: 12 }, { file: "<b>Map</b>", pages: 2 }, { file: "Art", pages: 2 }] }),
      list: CapillaryList(host("list"), { label: "Files", value: "n", onChange,
        items: [{ id: "n", label: "Notes" }, { id: "x", label: "Unavailable", disabled: true },
          { id: "m", label: "Map", detail: "Two pages" }] }),
      static: CapillaryList(host("static"), { label: "Steps", ordered: true, items: [{ id: "a", label: "Review" }] }),
    };
    document.forms[0].onsubmit = event => {
      event.preventDefault();
      window.saved = Object.fromEntries(new FormData(event.target));
      kit.status.set("Saved", "success");
    };
  });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  const title = page.getByLabel("Title", { exact: false });
  assert.equal(await title.getAttribute("aria-invalid"), "true");
  await title.fill("A");
  assert.equal(await page.locator("#input .cui-error").textContent(), "Too short");
  await title.fill("Atlas");
  assert.equal(await title.getAttribute("aria-invalid"), null);
  await page.getByLabel("Note", { exact: true }).fill("Final");
  await page.locator(".cui-select").selectOption("a5");
  await page.locator(".cui-field-label").click();
  assert.equal(await page.evaluate(() => document.activeElement.id), "file");
  await page.getByRole("checkbox").press("Space");
  await page.getByRole("switch").press("Space");
  await page.getByLabel("Portrait").press("ArrowRight");
  await page.getByRole("slider").press("ArrowRight");
  await page.getByLabel("Notes", { exact: true }).press("ArrowDown");
  assert.deepEqual(await page.evaluate(() => changes), ["A", "Atlas", "Final", "a5", true, false, "l", 14, "m"]);
  await save.click();
  assert.deepEqual(await page.evaluate(() => saved),
    { title: "Atlas", notes: "Final", paper: "a5", include: "on", layout: "l", size: "14" });
  assert.equal(await page.locator(".cui-badge").getAttribute("data-tone"), "success");
  await page.getByRole("button", { name: "Sort by Pages" }).press("Enter");
  assert.deepEqual(await page.locator("tbody td:first-child").allTextContents(), ["<b>Map</b>", "Art", "Notes"]);
  assert.equal(await page.locator("tbody b").count(), 0);
  assert.equal(await page.locator("th[aria-sort]").getAttribute("aria-sort"), "ascending");
  assert.equal(await page.locator("ol li").textContent(), "Review");
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => CapillaryUI.theme(theme), theme);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const violations = await page.evaluate(async () => (await axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    })).violations.map(v => [v.id, v.nodes.map(node => node.target)]));
    assert.deepEqual(violations, []);
  }
  await page.evaluate(() => {
    kit.save.setBusy(true);
    kit.save.setDisabled(true);
    kit.save.setLabel("Print");
    kit.title.set("A");
    kit.size.set(99);
    kit.paper.set("A4");
    kit.layout.set("p");
    kit.toggle.set(true);
    kit.check.set(false);
    kit.notes.set("Other");
  });
  assert.equal(await page.locator(".cui-action").textContent(), "Saving");
  assert.equal(await page.evaluate(() => kit.size.value), 24);
  assert.equal(await page.evaluate(() => changes.length), 9);
  await page.evaluate(() => { kit.save.setBusy(false); document.forms[0].reset(); });
  assert(await page.getByRole("button", { name: "Print" }).isDisabled());
  assert.deepEqual(await page.evaluate(() => [kit.title.value, kit.notes.value, kit.paper.value, kit.check.checked,
    kit.toggle.checked, kit.layout.value, kit.size.value, kit.list.value]), ["", "Draft", "", false, true, "p", 12, "n"]);
  assert.equal(await page.locator("#input .cui-error").textContent(), "");
  assert.equal(await page.locator("#slider output").textContent(), "12");
  assert.equal(await page.evaluate(() => kit.list.select("x")), false);
  await page.evaluate(() => { kit.table.set([]); kit.list.set([]); });
  assert.equal(await page.locator("tbody").textContent(), "No rows");
  assert.equal(await page.locator("#list [role=status]").textContent(), "No items");
  await page.evaluate(() => { for (const item of Object.values(kit)) item.destroy(); });
  assert.equal(await page.locator("main div > *").count(), 0);
});
