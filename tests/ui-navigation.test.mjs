import assert from "node:assert/strict";
import {uiTest} from "./ui-browser.mjs";

const focused = locator => locator.evaluate(node => node === document.activeElement);

uiTest("application menus switch with arrows and restore focus after commands, Escape and Tab",
    ["menubar"], async page => {
  await page.evaluate(() => {
    window.log = [];
    window.bar = CapillaryMenubar(document.querySelector("#menubar"), {
      label: "Editor",
      items: [
        { id: "file", label: "File", items: [
          { label: "New", run: () => log.push("new") },
          { label: "Open", disabled: true },
          { label: "Save", run: () => log.push("save") },
        ] },
        { id: "view", label: "View", items: [
          { label: "Guides", checked: true, run: checked => log.push(checked) },
        ] },
      ],
    });
    const after = document.createElement("button");
    after.textContent = "After";
    document.querySelector("main").append(after);
  });
  const item = name => page.getByRole("menuitem", { name, exact: true });
  const guides = page.getByRole("menuitemcheckbox");
  await item("File").press("ArrowUp");
  assert.ok(await focused(item("Save")));
  await page.keyboard.press("ArrowUp");
  assert.ok(await focused(item("New")));
  await page.keyboard.press("s");
  assert.ok(await focused(item("Save")));
  await page.keyboard.press("ArrowRight");
  assert.ok(await focused(guides));
  assert.equal(await page.evaluate(() => bar.value), "view");
  await page.keyboard.press("Space");
  assert.ok(await focused(item("View")));
  await item("View").click();
  assert.equal(await guides.getAttribute("aria-checked"), "false");
  await page.keyboard.press("Escape");
  assert.ok(await focused(item("View")));
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.deepEqual(await page.evaluate(() => log), [false, "new"]);
  await item("File").press("ArrowDown");
  await page.keyboard.press("Tab");
  assert.ok(await focused(page.getByRole("button", { name: "After" })));
  assert.equal(await page.getByRole("menu").count(), 0);
  await page.evaluate(() => { bar.open("file"); bar.destroy(); });
  assert.equal(await page.locator("#menubar > *").count(), 0);
  assert.equal(await page.evaluate(() => bar.open("file")), false);
});

uiTest("split button keeps the primary action independent and dismisses alternate actions",
    ["split-button"], async page => {
  await page.evaluate(() => {
    window.log = [];
    window.split = CapillarySplitButton(document.querySelector("#split-button"), {
      label: "Send", menuLabel: "Delivery", onClick: button => log.push(button.textContent),
      items: [
        { label: "Send now", run: () => log.push("now") },
        { label: "Schedule", disabled: true, run: () => log.push("never") },
        { label: "Save draft", run: () => log.push("draft") },
      ],
    });
  });
  const send = page.getByRole("button", { name: "Send" });
  const more = page.getByRole("button", { name: "Delivery" });
  await send.click();
  await more.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.ok(await focused(page.getByRole("menuitem", { name: "Save draft" })));
  await page.keyboard.press("Enter");
  assert.ok(await focused(more));
  await more.click();
  await page.mouse.click(450, 400);
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  await send.press("ArrowUp");
  await page.keyboard.press("Escape");
  assert.ok(await focused(more));
  await page.evaluate(() => { split.open(); split.setDisabled(true); });
  assert.ok(await send.isDisabled());
  assert.ok(await more.isDisabled());
  assert.equal(await page.evaluate(() => split.expanded), false);
  assert.deepEqual(await page.evaluate(() => log), ["Send", "draft"]);
  await page.evaluate(() => { split.setDisabled(false); split.open(); split.destroy(); });
  assert.equal(await page.locator("#split-button > *").count(), 0);
});

uiTest("navigation disclosures and breadcrumbs preserve link semantics and treat labels as text",
    ["navigation-menu", "breadcrumb"], async page => {
  await page.evaluate(() => {
    window.log = [];
    window.nav = CapillaryNavigationMenu(document.querySelector("#navigation-menu"), {
      label: "Studio", value: "home", onChange: id => log.push(id),
      items: [
        { id: "home", label: "Home", href: "#home" },
        { label: "Library", children: [
          { id: "icons", label: "Icons" },
          { id: "fonts", label: "Fonts" },
        ] },
        { id: "shared", label: "Shared" },
      ],
    });
    const items = [{ label: "Projects", href: "#projects" }, { label: "Studio" }, { label: "<img>" }];
    window.crumb = CapillaryBreadcrumb(document.querySelector("#breadcrumb"), {
      items, onSelect(item, i) {
        log.push(item.label);
        crumb.set(items.slice(0, i + 1));
      },
    });
  });
  const library = page.getByRole("button", { name: "Library" });
  await library.press("ArrowDown");
  assert.ok(await focused(page.getByRole("button", { name: "Icons" })));
  await page.keyboard.press("Escape");
  assert.ok(await focused(library));
  await library.click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => nav.value), "fonts");
  assert.equal(await library.getAttribute("aria-expanded"), "false");
  assert.ok(await focused(library));
  await library.click();
  assert.equal(await page.locator('#navigation-menu [aria-current="page"]').textContent(), "Fonts");
  await page.getByRole("button", { name: "Shared" }).focus();
  assert.equal(await library.getAttribute("aria-expanded"), "false");
  assert.equal(await page.getByRole("link", { name: "Home" }).getAttribute("href"), "#home");
  assert.equal(await page.getByRole("link", { name: "Projects" }).getAttribute("href"), "#projects");
  const current = page.locator("#breadcrumb [aria-current]");
  assert.equal(await current.textContent(), "<img>");
  assert.equal(await page.locator("#breadcrumb img").count(), 0);
  await page.getByRole("button", { name: "Studio", exact: true }).press("Enter");
  assert.equal(await current.textContent(), "Studio");
  assert.ok(await focused(current));
  assert.deepEqual(await page.evaluate(() => log), ["fonts", "Studio"]);
  await assert.rejects(page.evaluate(() => crumb.set([{ label: "Bad", href: "javascript:alert(1)" },
    { label: "Current" }])), /Unsafe/);
  await assert.rejects(page.evaluate(() => CapillaryNavigationMenu(document.querySelector("#navigation-menu"),
    { label: "Bad", items: [{ id: "bad", label: "Unsafe", href: "data:text/html,test" }] })), /Unsafe/);
  await page.evaluate(() => { nav.destroy(); crumb.destroy(); });
  assert.equal(await page.getByRole("navigation").count(), 0);
});

uiTest("steps skip disabled stages and pagination bounds work, restores focus and adapts to width",
    ["stepper", "pagination"], async page => {
  await page.evaluate(() => {
    window.log = [];
    window.steps = CapillaryStepper(document.querySelector("#stepper"), {
      label: "Setup", onChange: id => log.push(id),
      items: [{ id: "a", label: "First" }, { id: "b", label: "Second", disabled: true },
        { id: "c", label: "Last" }],
    });
    window.pager = CapillaryPagination(document.querySelector("#pagination"), {
      count: 1000000, page: 2, onChange: n => log.push(n),
    });
  });
  await page.getByRole("button", { name: "First" }).press("ArrowRight");
  assert.ok(await focused(page.getByRole("button", { name: "Last" })));
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => steps.value), "c");
  assert.equal(await page.evaluate(() => steps.next()), false);
  assert.equal(await page.evaluate(() => steps.previous()), true);
  assert.ok(await focused(page.locator('[aria-current="step"]')));
  assert.ok(await page.locator("#pagination button").count() <= 9);
  await page.getByRole("button", { name: "Page 3", exact: true }).click();
  assert.ok(await focused(page.locator('[aria-current="page"]')));
  await page.keyboard.press("End");
  assert.equal(await page.evaluate(() => pager.page), 1000000);
  const next = page.getByRole("button", { name: "Next page" });
  const prev = page.getByRole("button", { name: "Previous page" });
  assert.ok(await next.isDisabled());
  await page.evaluate(() => pager.setCount(2));
  assert.equal(await page.evaluate(() => pager.select(0)), false);
  await page.setViewportSize({ width: 240, height: 520 });
  assert.ok(await focused(page.locator('[aria-current="page"]')));
  await prev.click();
  assert.ok(await focused(next));
  assert.equal(await page.getByRole("status").textContent(), "1 of 2");
  assert.deepEqual(await page.evaluate(() => log), ["c", "a", 3, 1000000, 2, 1]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.evaluate(() => { steps.destroy(); pager.destroy(); });
  assert.equal(await page.locator("main button").count(), 0);
});

uiTest("button groups support RTL shortcuts and toggles expose single and multiple pressed states",
    ["button-group", "toggle-group"], async page => {
  await page.evaluate(() => {
    window.log = [];
    const items = [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta", disabled: true },
      { id: "c", label: "Charlie" }, { id: "d", label: "Delta" }];
    document.querySelector("#button-group").dir = "rtl";
    window.actions = CapillaryButtonGroup(document.querySelector("#button-group"), {
      label: "Actions", items, onClick: id => log.push(id),
    });
    window.styles = CapillaryToggleGroup(document.querySelector("#toggle-group"), {
      label: "Styles", items, multiple: true, value: ["a"], onChange: ids => log.push(ids),
    });
    const second = document.createElement("div");
    document.querySelector("main").append(second);
    window.mode = CapillaryToggleGroup(second, { label: "Mode", items, value: "c" });
  });
  const group = page.getByRole("group", { name: "Actions" });
  const styles = page.getByRole("toolbar", { name: "Styles" });
  await group.getByText("Alpha").press("ArrowLeft");
  assert.ok(await focused(group.getByText("Charlie")));
  await page.keyboard.press("Enter");
  await page.evaluate(() => actions.setDisabled("c", true));
  assert.ok(await focused(group.getByText("Alpha")));
  await styles.getByText("Alpha").press("ArrowRight");
  await page.keyboard.press("Space");
  assert.deepEqual(await page.evaluate(() => styles.value), ["a", "c"]);
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  assert.equal(await styles.getByText("Alpha").getAttribute("aria-pressed"), "false");
  await page.keyboard.press("Tab");
  assert.ok(await focused(page.getByRole("toolbar", { name: "Mode" }).getByText("Charlie")));
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => mode.value), undefined);
  assert.equal(await page.evaluate(() => mode.set("unknown")), false);
  assert.deepEqual(await page.evaluate(() => log), ["c", ["a", "c"], ["c"]]);
  await page.evaluate(() => { actions.destroy(); styles.destroy(); mode.destroy(); });
  assert.equal(await page.getByRole("button").count(), 0);
});
