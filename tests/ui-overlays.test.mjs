import assert from "node:assert/strict";
import { uiTest } from "./ui-browser.mjs";

const focused = locator => locator.evaluate(node => document.activeElement === node);

uiTest("modal focus returns to its launcher and alerts require an explicit choice",
    ["dialog", "alert-dialog"], async page => {
  await page.evaluate(() => {
    window.log = [];
    window.info = CapillaryDialog(document.getElementById("dialog"), {
      label: "Review", title: "Summary", content: "<img src=x>",
    });
    window.promptControl = CapillaryAlertDialog(document.getElementById("alert-dialog"), {
      label: "Discard", title: "Discard draft?", description: "This is permanent.",
      danger: true, confirm: "Delete", onConfirm: () => log.push("delete"), onCancel: () => log.push("cancel"),
    });
  });
  const review = page.getByRole("button", { name: "Review" });
  await page.evaluate(() => { info.open(); info.close(); });
  assert.ok(await focused(review));
  await review.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Summary" });
  assert.ok(await dialog.evaluate(node => node.matches(":modal")));
  assert.equal(await dialog.locator("img").count(), 0);
  assert.match(await dialog.textContent(), /<img src=x>/);
  await page.mouse.click(4, 4);
  assert.ok(await focused(review));
  const discard = page.getByRole("button", { name: "Discard" });
  await discard.click();
  const alert = page.getByRole("alertdialog", { name: "Discard draft?" });
  assert.ok(await focused(alert.getByRole("button", { name: "Cancel" })));
  await page.mouse.click(4, 4);
  assert.ok(await alert.isVisible());
  await page.keyboard.press("Escape");
  await alert.waitFor({ state: "hidden" });
  assert.ok(await focused(discard));
  await discard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => log), ["cancel", "delete"]);
  assert.ok(await focused(discard));
  await page.evaluate(() => {
    promptControl.open();
    promptControl.destroy();
    info.destroy();
    promptControl.open();
  });
  assert.equal(await page.locator("main * *").count(), 0);
  assert.deepEqual(await page.evaluate(() => log), ["cancel", "delete"]);
});

uiTest("navigation drawer reopens at the current destination and skips disabled items",
    ["drawer"], async page => {
  await page.evaluate(() => {
    window.route = CapillaryDrawer(document.getElementById("drawer"), {
      title: "Library", value: "notes",
      items: [{ id: "notes", label: "Notes" }, { id: "old", label: "Old", disabled: true },
        { id: "files", label: "Files" }],
      onSelect(id) { window.destination = id; },
    });
  });
  const launcher = page.locator(".cui-drawer");
  await launcher.click();
  const nav = page.getByRole("navigation", { name: "Library" });
  assert.ok(await focused(nav.getByRole("button", { name: "Notes" })));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.ok(await focused(launcher));
  assert.deepEqual(await page.evaluate(() => [destination, route.value, route.select("old")]), ["files", "files", false]);
  await launcher.click();
  assert.equal(await nav.locator('[aria-current="page"]:focus').textContent(), "Files");
  await page.keyboard.press("Home");
  await page.mouse.click(950, 10);
  assert.ok(await focused(launcher));
  assert.equal(await page.evaluate(() => route.value), "files");
});

uiTest("editing sheet validates, preserves failed drafts and commits only after save",
    ["sheet"], async page => {
  await page.setViewportSize({ width: 320, height: 420 });
  await page.evaluate(() => {
    window.editor = CapillarySheet(document.getElementById("sheet"), {
      title: "Notebook", fields: [
        { name: "title", label: "Name", required: true, value: "Notes",
          validate: value => value.length < 3 ? "Too short" : "" },
        { name: "access", label: "Access", options: ["Private", "Team"] },
      ],
      onSubmit(values) {
        if (values.title === "Taken") throw Error("Already in use");
        return new Promise(resolve => { window.finish = resolve; });
      },
    });
  });
  const launcher = page.locator(".cui-sheet");
  await launcher.click();
  const name = page.getByRole("textbox", { name: /Name/ });
  const save = page.getByRole("button", { name: "Save" });
  assert.ok(await focused(name));
  await name.fill("A");
  await save.click();
  assert.equal(await name.evaluate(input => input.validationMessage), "Too short");
  await name.fill("Taken");
  await save.click();
  assert.equal(await page.getByRole("alert").textContent(), "Already in use");
  assert.equal(await name.inputValue(), "Taken");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await launcher.click();
  assert.equal(await name.inputValue(), "Notes");
  await name.fill("Work");
  await page.getByRole("combobox").selectOption("Team");
  await save.click();
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => [editor.busy, editor.isOpen, editor.values.title]), [true, true, "Notes"]);
  await page.evaluate(() => window.finish());
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.ok(await focused(launcher));
  assert.deepEqual(await page.evaluate(() => editor.values), { title: "Work", access: "Team" });
  await launcher.click();
  await name.fill("Temporary");
  await page.getByRole("button", { name: "Cancel" }).click();
  await launcher.click();
  assert.equal(await name.inputValue(), "Work");
  await save.click();
  await page.evaluate(() => { editor.destroy(); window.finish(); });
  assert.equal(await page.locator("#sheet *").count(), 0);
});

uiTest("dropdown supports arrow keys, first-letter search, activation and Tab exit",
    ["dropdown-menu"], async page => {
  await page.evaluate(() => {
    window.log = [];
    const after = document.createElement("button");
    after.textContent = "Next";
    after.style.marginLeft = "300px";
    document.querySelector("main").append(after);
    window.commands = CapillaryDropdownMenu(document.getElementById("dropdown-menu"), {
      label: "Actions", items: ["Copy", "Delete", "Move", "Archive"].map(label => ({
        label, disabled: label === "Delete", run: () => log.push(label),
      })),
    });
  });
  const trigger = page.getByRole("button", { name: "Actions" });
  const current = page.locator('[role="menuitem"]:focus');
  await trigger.press("ArrowUp");
  assert.equal(await current.textContent(), "Archive");
  await page.keyboard.press("ArrowDown");
  assert.equal(await current.textContent(), "Copy");
  await page.keyboard.press("ArrowDown");
  assert.equal(await current.textContent(), "Move");
  await page.keyboard.press("Home");
  assert.equal(await current.textContent(), "Copy");
  await page.keyboard.press("End");
  assert.equal(await current.textContent(), "Archive");
  await page.keyboard.press("m");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => log), ["Move"]);
  assert.ok(await focused(trigger));
  assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  await trigger.click();
  await page.keyboard.press("Escape");
  assert.ok(await focused(trigger));
  await trigger.press("ArrowDown");
  await page.keyboard.press("Tab");
  const next = page.getByRole("button", { name: "Next" });
  assert.ok(await focused(next));
  await trigger.click();
  await next.click();
  assert.ok(await focused(next));
  assert.equal(await page.evaluate(() => commands.isOpen), false);
});

uiTest("popover stays anchored inside a clipped scroller and dismisses before its parent dialog",
    ["dialog", "popover"], async page => {
  await page.setViewportSize({ width: 320, height: 400 });
  await page.evaluate(() => {
    const host = document.getElementById("popover");
    Object.assign(host.style, { height: "80px", marginTop: "290px", overflow: "auto", textAlign: "end" });
    const input = document.createElement("input");
    input.setAttribute("aria-label", "Find");
    window.search = CapillaryPopover(host, { label: "Search", title: "Find notes", content: input });
    const spacer = document.createElement("div");
    spacer.style.height = "100px";
    host.append(spacer);
  });
  const launcher = page.locator(".cui-popover");
  await launcher.click();
  const popup = page.getByRole("dialog", { name: "Find notes" });
  assert.ok(await focused(page.getByRole("textbox", { name: "Find" })));
  const box = await popup.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 320);
  assert.ok(box.y + box.height < (await launcher.boundingBox()).y);
  await page.evaluate(() => { document.getElementById("popover").scrollTop = 10; });
  await page.waitForFunction(y => document.querySelector('[role="dialog"]').getBoundingClientRect().top < y, box.y);
  await page.evaluate(() => { document.getElementById("popover").scrollTop = 50; });
  await popup.waitFor({ state: "hidden" });
  await page.evaluate(() => { document.getElementById("popover").scrollTop = 0; });
  await launcher.click();
  await popup.getByRole("heading").click();
  await page.keyboard.press("Escape");
  assert.ok(await focused(launcher));
  await page.evaluate(() => {
    const host = document.getElementById("popover");
    host.removeAttribute("style");
    window.parentModal = CapillaryDialog(document.getElementById("dialog"), { title: "Notes", content: host });
    parentModal.open();
  });
  await launcher.click();
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => [search.isOpen, parentModal.isOpen]), [false, true]);
  assert.ok(await focused(launcher));
  await launcher.click();
  await page.locator("dialog > h2").click();
  assert.ok(await popup.isHidden());
  await page.evaluate(() => { search.destroy(); parentModal.destroy(); });
  assert.equal(await page.locator("dialog, [popover]").count(), 0);
});

uiTest("tooltip describes the trigger, supports hover and keyboard dismissal and clears timers",
    ["tooltip"], async page => {
  await page.evaluate(() => {
    window.help = CapillaryTooltip(document.getElementById("tooltip"), {
      label: "Updates", text: "Sync when online", delay: 20,
    });
  });
  const trigger = page.locator(".cui-tooltip");
  const tip = page.getByRole("tooltip");
  await trigger.hover();
  await tip.waitFor();
  assert.equal(await trigger.getAttribute("aria-describedby"), await tip.getAttribute("id"));
  await tip.hover();
  assert.ok(await tip.isVisible());
  await page.mouse.move(500, 500);
  await tip.waitFor({ state: "hidden" });
  await trigger.focus();
  assert.ok(await tip.isVisible());
  await page.evaluate(() => help.setText("<b>Offline</b>"));
  assert.equal(await tip.textContent(), "<b>Offline</b>");
  assert.equal(await tip.locator("b").count(), 0);
  await page.keyboard.press("Escape");
  assert.ok(await focused(trigger));
  assert.ok(await tip.isHidden());
  await page.evaluate(() => {
    help.trigger.dispatchEvent(new PointerEvent("pointerenter"));
    help.destroy();
    help.open();
  });
  assert.equal(await page.locator("#tooltip *").count(), 0);
  assert.equal(await page.evaluate(() => help.isOpen), false);
});
