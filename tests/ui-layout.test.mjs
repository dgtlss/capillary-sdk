import assert from "node:assert/strict";
import { uiTest } from "./ui-browser.mjs";

uiTest("card and panel compose live nodes and render strings literally", ["card", "panel", "separator"], async page => {
  await page.setViewportSize({ width: 260, height: 600 });
  await page.evaluate(() => {
    const footer = document.createElement("button");
    footer.textContent = "Save";
    footer.onclick = () => window.saved = true;
    const content = document.createElement("div");
    window.card = CapillaryCard(document.querySelector("#card"), {
      title: "Album", description: "<i>Preview</i>", content, footer,
    });
    window.panel = CapillaryPanel(content, { title: "Notes", content: "<img src=x>", height: 100 });
    window.divider = CapillarySeparator(document.querySelector("#separator"), { label: "Last week" });
  });
  const card = page.getByRole("article", { name: "Album" });
  assert.equal(await card.getByRole("region", { name: "Notes" }).count(), 1);
  assert.equal(await card.locator("img, i").count(), 0);
  assert.match(await card.textContent(), /<i>Preview<\/i>Notes<img src=x>/);
  await card.getByRole("button").click();
  assert.equal(await page.evaluate(() => saved), true);
  const rule = page.getByRole("separator", { name: "Last week" });
  assert.equal(await rule.getAttribute("aria-orientation"), "horizontal");
  await page.evaluate(() => {
    panel.setTitle("Captions");
    panel.setContent("a".repeat(200));
    divider.setOrientation("vertical");
  });
  assert.equal(await rule.getAttribute("aria-orientation"), "vertical");
  assert.equal(await card.getByRole("region", { name: "Captions" }).count(), 1);
  assert.equal(await page.evaluate(() => panel.body.scrollHeight > panel.body.clientHeight &&
    document.documentElement.scrollWidth <= innerWidth), true);
  await page.evaluate(() => {
    panel.destroy();
    card.setContent("<b>Saved</b>");
    divider.destroy();
    window.decoration = CapillarySeparator(document.querySelector("#separator"), { decorative: true });
    divider.destroy();
  });
  assert.equal(await page.getByRole("separator").count(), 0);
  assert.equal(await page.locator(".cui-separator").isVisible(), true);
  assert.equal(await card.locator(".cui-card-body").textContent(), "<b>Saved</b>");
  await page.evaluate(() => { card.destroy(); decoration.destroy(); });
  assert.equal(await page.locator("main > div > *").count(), 0);
});

uiTest("accordion skips disabled headings, restores focus and preserves panel state", ["accordion"], async page => {
  await page.evaluate(() => {
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Filename");
    window.changes = [];
    window.sections = CapillaryAccordion(document.querySelector("#accordion"), {
      items: [
        { id: "a", label: "First", content: field },
        { id: "b", label: "Locked", content: "Beta", disabled: true },
        { id: "c", label: "Last", content: "Gamma" },
      ],
      expanded: ["a"],
      onChange: ids => changes.push(ids),
    });
  });
  const first = page.getByRole("button", { name: "First" });
  const last = page.getByRole("button", { name: "Last" });
  const field = page.getByRole("textbox");
  await field.fill("Seaside");
  await page.evaluate(() => sections.toggle("c"));
  assert.equal(await first.evaluate(button => button === document.activeElement), true);
  assert.equal(await field.isVisible(), false);
  await first.press("ArrowDown");
  assert.equal(await last.evaluate(button => button === document.activeElement), true);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  assert.equal(await field.inputValue(), "Seaside");
  assert.equal(await last.getAttribute("aria-expanded"), "false");
  await first.press("End");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => changes), [["c"], ["a"], ["c"]]);
  assert.equal(await page.evaluate(() => sections.toggle("b")), false);
  await page.evaluate(() => {
    window.oldButton = sections.element.querySelector("button");
    sections.destroy();
    oldButton.click();
    window.sections = CapillaryAccordion(document.querySelector("#accordion"), {
      multiple: true,
      items: ["a", "b"].map(id => ({ id, label: id, content: id })),
    });
    sections.toggle("a");
    sections.toggle("b");
  });
  assert.deepEqual(await page.evaluate(() => [sections.expanded, changes.length]), [["a", "b"], 3]);
  assert.equal(await page.getByRole("group").count(), 2);
  await page.evaluate(() => sections.destroy());
  assert.equal(await page.locator("#accordion > *").count(), 0);
});

uiTest("collapsible keeps a native fieldset mounted while hidden", ["collapsible", "fieldset"], async page => {
  await page.evaluate(() => {
    const form = document.createElement("form");
    const inputs = document.createDocumentFragment();
    for (const name of ["Title", "Owner"]) {
      const input = document.createElement("input");
      input.name = name;
      input.setAttribute("aria-label", name);
      input.disabled = name === "Owner";
      inputs.append(input);
    }
    window.fields = CapillaryFieldset(form, { legend: "Details", hint: "Album info", content: inputs });
    window.openStates = [];
    window.disclosure = CapillaryCollapsible(document.querySelector("#collapsible"), {
      label: "Edit", content: form, onChange: value => openStates.push(value),
    });
  });
  const trigger = page.getByRole("button", { name: "Edit" });
  assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  await trigger.press("Enter");
  const title = page.getByRole("group", { name: "Details" }).getByRole("textbox", { name: "Title" });
  await title.fill("Cliffs");
  await page.evaluate(() => disclosure.setOpen(false));
  assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
  await page.keyboard.press("Space");
  assert.equal(await title.inputValue(), "Cliffs");
  await page.evaluate(() => fields.setDisabled(true));
  assert.equal(await title.isDisabled(), true);
  assert.equal(await page.evaluate(() => new FormData(fields.element.form).has("Title")), false);
  await page.evaluate(() => fields.setDisabled(false));
  assert.equal(await title.isEnabled(), true);
  assert.equal(await page.getByRole("textbox", { name: "Owner" }).isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => {
    const button = disclosure.element.querySelector("button");
    fields.destroy();
    disclosure.destroy();
    button.click();
    disclosure.toggle();
    return openStates;
  }), [true, false, true]);
  assert.equal(await page.locator("main > div > *").count(), 0);
});

uiTest("scroll area exposes native keyboard scrolling and releases the scroll handler", ["scroll-area"], async page => {
  await page.evaluate(() => {
    const content = document.createElement("div");
    content.style.height = "1200px";
    content.style.width = "1200px";
    window.area = CapillaryScrollArea(document.querySelector("#scroll-area"), {
      label: "Journal", content, onScroll: position => window.latest = position,
    });
  });
  const region = page.getByRole("region", { name: "Journal" });
  assert.equal(await region.isVisible(), true);
  await region.press("PageDown");
  await page.waitForFunction(() => window.latest?.top > 0);
  await page.evaluate(() => area.scrollTo({ left: 50 }));
  await page.waitForFunction(() => latest.left === 50);
  assert.equal(await page.evaluate(() => area.position.left), 50);
  await page.evaluate(() => {
    area.setContent("<b>Done</b>");
    area.destroy();
    window.latest = null;
    area.element.dispatchEvent(new Event("scroll"));
  });
  assert.deepEqual(await page.evaluate(() => [latest, area.element.textContent]), [null, "<b>Done</b>"]);
  assert.equal(await region.count(), 0);
});

uiTest("resizable panels clamp pointer and keyboard changes and track orientation", ["resizable-panels"], async page => {
  await page.evaluate(() => {
    window.changes = [];
    window.split = CapillaryResizablePanels(document.querySelector("#resizable-panels"), {
      label: "Library", first: "Photos", second: "Preview", size: 35, min: 20, max: 75,
      onResize: value => changes.push(value),
    });
  });
  const handle = page.getByRole("separator", { name: "Library" });
  assert.equal(await handle.getAttribute("aria-orientation"), "vertical");
  assert.equal(await handle.getAttribute("aria-valuenow"), "35");
  await handle.press("Shift+ArrowRight");
  await handle.press("End");
  await handle.press("ArrowRight");
  await handle.press("Home");
  await handle.press("Enter");
  assert.deepEqual(await page.evaluate(() => changes), [45, 75, 20, 35]);
  const bounds = await handle.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(945, bounds.y + 50);
  await page.mouse.up();
  assert.equal(await handle.getAttribute("aria-valuetext"), "75%");
  await handle.dblclick();
  assert.equal(await page.evaluate(() => split.size), 35);
  await page.evaluate(() => split.element.dir = "rtl");
  await handle.press("ArrowLeft");
  assert.equal(await page.evaluate(() => split.size), 36);
  await page.setViewportSize({ width: 300, height: 500 });
  assert.equal(await page.evaluate(() => {
    const { first, second } = split;
    return Math.abs(first.clientWidth / (first.clientWidth + second.clientWidth) - .36) < .01;
  }), true);
  await page.evaluate(() => {
    const old = split;
    const bar = old.element.querySelector('[role="separator"]');
    old.destroy();
    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));
    window.split = CapillaryResizablePanels(document.querySelector("#resizable-panels"), {
      label: "Library", first: document.createElement("input"), second: "Preview",
      orientation: "vertical", min: 0, max: 100,
    });
  });
  assert.equal(await page.evaluate(() => changes.at(-1)), 36);
  assert.equal(await handle.getAttribute("aria-orientation"), "horizontal");
  await handle.press("Shift+ArrowDown");
  assert.equal(await page.evaluate(() => split.first.clientHeight === split.second.clientHeight), true);
  await handle.press("ArrowUp");
  assert.equal(await page.evaluate(() => split.size), 49);
  await page.locator("#resizable-panels input").focus();
  await page.evaluate(() => split.resize(0));
  assert.equal(await handle.evaluate(element => element === document.activeElement), true);
  assert.deepEqual(await page.evaluate(() => [split.first.clientHeight, split.first.inert]), [0, true]);
  await handle.press("End");
  assert.deepEqual(await page.evaluate(() => [split.first.inert, split.second.inert]), [false, true]);
  await page.evaluate(() => split.destroy());
  assert.equal(await page.locator("#resizable-panels > *").count(), 0);
});
