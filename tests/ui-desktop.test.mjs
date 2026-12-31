import assert from "node:assert/strict";
import { uiTest } from "./ui-browser.mjs";

uiTest("panels move within and between docks and restore a saved layout without replacing content", ["dockable-panels"], async page => {
  await page.evaluate(() => {
    window.edited = document.createElement("input");
    edited.value = "Draft";
    window.panels = CapillaryDockablePanels(document.querySelector("#dockable-panels"), {
      panels: [
        { id: "a", label: "Files", content: edited },
        { id: "b", label: "Notes", content: "Notes" },
        { id: "c", label: "Info", content: "<img>" }
      ],
      onChange: layout => { window.saved = layout; }
    });
  });
  await page.getByRole("button", { name: "Move Info up" }).press("Enter");
  assert.deepEqual(await page.evaluate(() => saved), { start: ["c", "a"], end: ["b"] });
  await page.getByRole("button", { name: "Move Files to other dock" }).click();
  const layout = await page.evaluate(() => panels.layout);
  assert.deepEqual(layout, { start: ["c"], end: ["b", "a"] });
  await page.getByRole("button", { name: "Reset layout" }).click();
  assert.deepEqual(await page.evaluate(() => panels.layout), { start: ["a", "c"], end: ["b"] });
  await page.evaluate(layout => panels.restore(layout), layout);
  await assert.rejects(page.evaluate(() => panels.restore({ start: ["c", "a"], end: ["a"] })), /every panel/);
  assert.deepEqual(await page.evaluate(() => panels.layout), layout);
  assert.equal(await page.evaluate(() => document.querySelector("input") === edited), true);
  assert.equal(await page.locator("img").count(), 0);
  await page.getByText("Files", { exact: true }).dragTo(page.getByRole("group", { name: "First dock" }));
  assert.ok(await page.evaluate(() => panels.layout.start.includes("a")));
  await page.evaluate(() => panels.destroy());
  assert.equal(await page.locator("#dockable-panels > *").count(), 0);
});

uiTest("preference groups retain edits and accept silent updates from the app", ["settings-window"], async page => {
  await page.evaluate(() => {
    CapillaryUI.theme("dark", "macos");
    window.changes = [];
    window.settings = CapillarySettingsWindow(document.querySelector("#settings-window"), {
      groups: [
        { id: "general", label: "General", fields: [{ name: "restore", type: "checkbox", label: "Restore", value: true }] },
        { id: "profile", label: "Profile", fields: [
          { name: "name", type: "text", label: "Name", value: "Sam" },
          { name: "size", type: "select", label: "Size", value: "S", options: ["S", "M"] }
        ] }
      ],
      onChange: (...args) => changes.push(args)
    });
  });
  await page.getByLabel("Restore").press("Space");
  await page.getByRole("button", { name: "Profile" }).press("Enter");
  await page.getByLabel("Name").fill("Lee");
  await page.getByLabel("Size").selectOption("M");
  await page.evaluate(() => settings.set("restore", true));
  assert.deepEqual(await page.evaluate(() => changes), [["restore", false], ["name", "Lee"], ["size", "M"]]);
  assert.deepEqual(await page.evaluate(() => settings.values), { restore: true, name: "Lee", size: "M" });
  await assert.rejects(page.evaluate(() => settings.set("size", "L")), /Invalid value/);
  await page.evaluate(() => settings.select("general"));
  assert.equal(await page.getByLabel("Restore").isChecked(), true);
  await page.evaluate(() => settings.destroy());
  assert.equal(await page.locator("#settings-window > *").count(), 0);
});

uiTest("recorder captures one local combination, cancels on Escape or Tab and cleans up", ["shortcut-recorder"], async page => {
  await page.evaluate(() => {
    window.changes = [];
    window.recorder = CapillaryShortcutRecorder(document.querySelector("#shortcut-recorder"), {
      label: "Quick notes", onChange: value => changes.push(value)
    });
  });
  const button = page.locator("button[aria-pressed]");
  await button.press("Enter");
  await page.keyboard.press("Control+Shift+K");
  assert.equal(await page.evaluate(() => recorder.value), "Ctrl+Shift+K");
  await button.click();
  await page.keyboard.press("Escape");
  await button.click();
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => recorder.recording), false);
  await page.getByRole("button", { name: "Clear Quick notes" }).click();
  assert.deepEqual(await page.evaluate(() => changes), ["Ctrl+Shift+K", ""]);
  await page.evaluate(() => {
    recorder.start();
    const record = document.activeElement;
    recorder.destroy();
    record.dispatchEvent(new KeyboardEvent("keydown", { key: "R" }));
  });
  assert.equal(await page.evaluate(() => recorder.value), "");
});

uiTest("command bar searches, skips disabled actions and runs with focus on the combobox", ["command-bar"], async page => {
  await page.evaluate(() => {
    window.runs = [];
    window.bar = CapillaryCommandBar(document.querySelector("#command-bar"), {
      commands: [
        { label: "New file", run: () => runs.push("new") },
        { label: "Save file", disabled: true, run: () => runs.push("save") },
        { label: "Open file", keywords: "recent", run: () => runs.push("open") }
      ]
    });
  });
  const input = page.getByRole("combobox");
  await input.press("ArrowDown");
  await input.press("Enter");
  await input.fill("recent file");
  assert.equal(await page.getByRole("option").count(), 1);
  await input.fill("missing");
  assert.equal(await input.getAttribute("aria-activedescendant"), null);
  await input.press("Enter");
  await input.press("Escape");
  await page.getByRole("option", { name: "New file" }).click();
  assert.deepEqual(await page.evaluate(() => runs), ["open", "new"]);
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector("input")), true);
  await page.evaluate(() => { bar.set([]); bar.destroy(); });
  assert.equal(await page.locator("#command-bar > *").count(), 0);
});

uiTest("notification centre preserves app history and focus across archive and restore", ["notification-centre"], async page => {
  await page.evaluate(() => {
    window.centre = CapillaryNotificationCentre(document.querySelector("#notification-centre"), {
      items: [{ id: "a", title: "Export" }, { id: "b", title: "Review" }],
      onChange: items => { window.snapshot = items; }
    });
  });
  await page.getByRole("button", { name: "Archive Export" }).press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Archive Review");
  await page.getByRole("button", { name: "Mark all read" }).click();
  assert.equal(await page.getByRole("status").textContent(), "0 unread");
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("button", { name: "Restore Export" }).click();
  assert.equal(await page.getByText("No archived notifications").isVisible(), true);
  await page.evaluate(() => { snapshot[0].archived = true; centre.showHistory(false); });
  assert.equal(await page.getByRole("listitem").count(), 2);
  await page.evaluate(() => { centre.push({ id: "c", title: "<img>" }); centre.remove("b"); });
  assert.equal(await page.locator("img").count(), 0);
  assert.equal(await page.getByRole("status").textContent(), "1 unread");
  await page.evaluate(() => centre.destroy());
  assert.equal(await page.locator("#notification-centre > *").count(), 0);
});

uiTest("downloads use app progress, preserve focus and wait for explicit cancel and retry updates", ["download-manager"], async page => {
  await page.evaluate(() => {
    window.calls = [];
    window.manager = CapillaryDownloadManager(document.querySelector("#download-manager"), {
      items: [{ id: "a", name: "Media", state: "running" }],
      onProgress: (...args) => calls.push(args),
      onCancel: id => calls.push(["cancel", id]),
      onRetry: (id, control) => { calls.push(["retry", id]); control.update(id, { state: "running" }); }
    });
  });
  const progress = page.getByRole("progressbar", { name: "Media" });
  assert.equal(await progress.getAttribute("value"), null);
  const cancel = page.getByRole("button", { name: "Cancel Media" });
  await cancel.focus();
  await page.evaluate(() => manager.update("a", { received: 32, total: 64 }));
  assert.equal(await progress.evaluate(node => node.position), .5);
  assert.equal(await cancel.evaluate(node => document.activeElement === node), true);
  await cancel.press("Enter");
  assert.equal(await page.evaluate(() => manager.items[0].state), "running");
  await page.evaluate(() => manager.update("a", { state: "cancelled" }));
  await page.getByRole("button", { name: "Retry Media" }).click();
  assert.deepEqual(await page.evaluate(() => calls), [["a", 32, 64], ["cancel", "a"], ["retry", "a"]]);
  await assert.rejects(page.evaluate(() => manager.update("a", { received: 65 })), /byte counts/);
  await page.evaluate(() => manager.update("a", { received: 64, state: "done" }));
  assert.equal(await page.getByRole("button").count(), 0);
  await page.evaluate(() => manager.remove("a"));
  assert.equal(await page.getByText("No downloads").isVisible(), true);
  await page.evaluate(() => manager.destroy());
  assert.equal(await page.locator("#download-manager > *").count(), 0);
});

uiTest("multiple command bars and recorders stay independent in a narrow host", ["command-bar", "shortcut-recorder"], async page => {
  await page.setViewportSize({ width: 260, height: 700 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.evaluate(() => {
    window.bars = [];
    window.recorders = [];
    for (const label of ["Project", "Editor"]) {
      bars.push(CapillaryCommandBar(document.querySelector("#command-bar").appendChild(document.createElement("div")), {
        label, commands: [{ label: "Copy", run() {} }]
      }));
      recorders.push(CapillaryShortcutRecorder(document.querySelector("#shortcut-recorder").appendChild(document.createElement("div")), {
        label
      }));
    }
    recorders[1].start();
  });
  await page.keyboard.press("Control+Space");
  assert.deepEqual(await page.evaluate(() => recorders.map(control => control.value)), ["", "Ctrl+Space"]);
  await page.getByRole("combobox", { name: "Editor" }).fill("save");
  assert.deepEqual(await page.evaluate(() => bars.map(control => control.query)), ["", "save"]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.evaluate(() => [...bars, ...recorders].forEach(control => control.destroy()));
});
