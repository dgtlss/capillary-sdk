import assert from "node:assert/strict";
import { uiTest } from "./ui-browser.mjs";

async function wrapForm(page) {
  await page.evaluate(() => {
    const main = document.querySelector("main");
    const form = document.createElement("form");
    form.append(...main.children);
    main.append(form);
    form.addEventListener("submit", event => event.preventDefault());
    window.data = () => [...new FormData(form)];
    window.changes = [];
  });
}

uiTest("password visibility, strength and OTP completion follow native form state",
    ["password-input", "otp-input"], async page => {
  await wrapForm(page);
  await page.evaluate(() => {
    window.password = CapillaryPasswordInput(document.getElementById("password-input"), {
      label: "New password", name: "password", required: true,
    });
    window.otp = CapillaryOtpInput(document.getElementById("otp-input"), {
      name: "code", length: 5, value: "01", onComplete: code => changes.push(code),
    });
  });
  const input = page.getByLabel("New password");
  await input.fill("example phrase 1234");
  await page.getByRole("button", { name: "Show password" }).press("Space");
  assert.equal(await input.getAttribute("type"), "text");
  assert.equal(await page.getByRole("status").innerText(), "Strong");
  const code = page.getByLabel("Verification code");
  assert.equal(await code.evaluate(el => el.checkValidity()), false);
  await code.fill("01 2-34x56");
  assert.deepEqual(await page.evaluate(() => changes), ["01234"]);
  assert.deepEqual(await page.evaluate(() => data()), [["password", "example phrase 1234"], ["code", "01234"]]);
  await code.press("ArrowLeft");
  await code.press("Backspace");
  assert.equal(await code.inputValue(), "0124");
  await page.evaluate(() => {
    password.element.form.addEventListener("reset", e => e.preventDefault(), { once: true });
    password.element.form.reset();
  });
  assert.equal(await page.evaluate(() => password.visible), true);
  await page.evaluate(() => password.element.form.reset());
  assert.deepEqual(await page.evaluate(() => [password.visible, password.strength, otp.complete, otp.value]), [false, 0, false, "01"]);
  await page.evaluate(() => { password.setDisabled(true); otp.setDisabled(true); });
  assert.deepEqual(await page.evaluate(() => data()), []);
  await page.evaluate(() => { password.destroy(); otp.destroy(); });
  assert.equal(await page.locator("form input, form button").count(), 0);
});

uiTest("mask handles formatted paste, separator deletion and partial values", ["input-mask"], async page => {
  await wrapForm(page);
  await page.evaluate(() => {
    window.mask = CapillaryInputMask(document.getElementById("input-mask"), {
      name: "batch", label: "Batch", mask: "AA-###", value: "AB042",
      onChange: (value, raw) => changes.push([value, raw]),
    });
  });
  const input = page.getByLabel("Batch");
  assert.equal(await input.inputValue(), "AB-042");
  await input.fill("4CD-1Z2");
  assert.equal(await input.evaluate(el => el.checkValidity()), false);
  await input.press("3");
  assert.deepEqual(await page.evaluate(() => changes.at(-1)), ["CD-123", "CD123"]);
  assert.deepEqual(await page.evaluate(() => data()), [["batch", "CD-123"]]);
  await input.evaluate(el => el.setSelectionRange(2, 2));
  await input.press("Delete");
  assert.equal(await input.inputValue(), "CD-23");
  assert.equal(await input.evaluate(el => el.selectionStart), 2);
  await page.evaluate(() => mask.element.form.reset());
  assert.deepEqual(await page.evaluate(() => [mask.value, mask.raw, mask.complete, mask.element.checkValidity()]),
    ["AB-042", "AB042", true, true]);
});

uiTest("tags support paste, duplicates, keyboard removal, safe text and repeated names", ["tags-input"], async page => {
  await wrapForm(page);
  await page.evaluate(() => {
    window.tags = CapillaryTagsInput(document.getElementById("tags-input"), {
      label: "Topics", name: "topic", value: ["Notes"], required: true, onChange: values => changes.push(values),
    });
  });
  const input = page.getByLabel("Topics");
  await input.fill("Notes");
  await input.press("Enter");
  assert.deepEqual(await page.evaluate(() => changes), []);
  await input.evaluate(el => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "Docs, Notes\n<img>");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  });
  assert.deepEqual(await page.evaluate(() => data()), [["topic", "Notes"], ["topic", "Docs"], ["topic", "<img>"]]);
  assert.equal(await page.locator("img").count(), 0);
  await input.press("Backspace");
  await page.getByRole("button", { name: "Remove Notes" }).press("Enter");
  assert.ok(await input.evaluate(el => el === document.activeElement));
  await input.press("Backspace");
  assert.equal(await input.evaluate(el => el.checkValidity()), false);
  await input.fill("Plan");
  await input.press(",");
  assert.equal(await input.evaluate(el => el.checkValidity()), true);
  await page.evaluate(() => tags.element.form.reset());
  assert.deepEqual(await page.evaluate(() => data()), [["topic", "Notes"]]);
  await page.evaluate(() => tags.setDisabled(true));
  assert.deepEqual(await page.evaluate(() => data()), []);
});

uiTest("multi-select keeps search separate from selected ids and skips disabled items", ["multi-select"], async page => {
  await wrapForm(page);
  await page.evaluate(() => {
    window.multi = CapillaryMultiSelect(document.getElementById("multi-select"), {
      name: "person", label: "Reviewers", value: ["jo"], required: true,
      items: [{ id: "jo", label: "Jo" }, { id: "al", label: "Alex", disabled: true },
        { id: "ai", label: "Aisha", keywords: "Design" }],
      onChange: ids => changes.push(ids),
    });
  });
  const input = page.getByRole("combobox");
  await input.fill("a");
  assert.equal(await page.getByRole("option").count(), 2);
  await input.press("Enter");
  assert.deepEqual(await page.evaluate(() => data()), [["person", "jo"], ["person", "ai"]]);
  await input.fill("design");
  assert.equal(await page.getByRole("option", { selected: true }).count(), 1);
  await page.getByRole("option").click();
  await input.press("Escape");
  assert.equal(await input.getAttribute("aria-expanded"), "false");
  assert.deepEqual(await page.evaluate(() => changes), [["jo", "ai"], ["jo"]]);
  await input.press("Backspace");
  await input.fill("unknown");
  assert.equal(await input.evaluate(el => el.checkValidity()), false);
  await page.evaluate(() => multi.element.form.reset());
  assert.equal(await input.inputValue(), "");
  assert.deepEqual(await page.evaluate(() => data()), [["person", "jo"]]);
  await input.press("ArrowDown");
  await page.evaluate(() => multi.destroy());
  assert.equal(await page.locator("[popover], form input").count(), 0);
});

uiTest("autocomplete commits only explicit suggestions and retains free text on blur", ["autocomplete"], async page => {
  await wrapForm(page);
  await page.evaluate(() => {
    window.auto = CapillaryAutocomplete(document.getElementById("autocomplete"), {
      name: "city", value: "Bath", items: ["Bristol", "Brighton", "Bath"], onChange: text => changes.push(text),
    });
  });
  const input = page.getByRole("combobox");
  await input.fill("Br");
  await input.press("Enter");
  assert.equal(await input.inputValue(), "Br");
  await input.press("ArrowUp");
  await input.press("Enter");
  assert.equal(await input.inputValue(), "Brighton");
  await input.fill("Oxford");
  await input.press("Tab");
  assert.deepEqual(await page.evaluate(() => data()), [["city", "Oxford"]]);
  await input.fill("Bri");
  await page.getByRole("option", { name: "Bristol" }).click();
  assert.equal(await page.evaluate(() => changes.at(-1)), "Bristol");
  await page.evaluate(() => auto.element.form.reset());
  assert.equal(await input.inputValue(), "Bath");
});

uiTest("tree-select navigates and expands branches without committing until chosen", ["tree-select"], async page => {
  await wrapForm(page);
  await page.evaluate(() => {
    window.tree = CapillaryTreeSelect(document.getElementById("tree-select"), {
      name: "folder", required: true, nodes: [{ id: "root", label: "Work", children: [
        { id: "in", label: "Inbox", disabled: true }, { id: "out", label: "Outbox" },
      ] }], onChange: id => changes.push(id),
    });
  });
  const input = page.getByRole("combobox");
  await input.press("ArrowDown");
  await input.press("ArrowRight");
  assert.equal(await page.getByRole("treeitem").count(), 3);
  await input.press("ArrowRight");
  await input.press("Enter");
  assert.deepEqual(await page.evaluate(() => changes), []);
  await input.press("ArrowDown");
  await input.press("Enter");
  assert.equal(await input.inputValue(), "Outbox");
  assert.deepEqual(await page.evaluate(() => data()), [["folder", "out"]]);
  await input.click();
  await input.press("ArrowLeft");
  await input.press("ArrowLeft");
  assert.equal(await page.getByRole("treeitem").count(), 1);
  await input.press("Escape");
  assert.equal(await input.getAttribute("aria-activedescendant"), null);
  assert.equal(await input.inputValue(), "Outbox");
  await input.click();
  await page.getByRole("treeitem", { name: "Work" }).click();
  assert.deepEqual(await page.evaluate(() => changes), ["out", "root"]);
  await page.evaluate(() => tree.element.form.reset());
  assert.equal(await input.evaluate(el => el.checkValidity()), false);
  await page.evaluate(() => { tree.set("out"); tree.setDisabled(true); });
  assert.deepEqual(await page.evaluate(() => data()), []);
});

uiTest("mask distinguishes a typed first digit from a formatted dial prefix", ["input-mask"], async page => {
  await page.evaluate(() => {
    window.phone = CapillaryInputMask(document.getElementById("input-mask"), {
      label: "Phone", mask: "+1 (###) ###-####",
    });
  });
  const input = page.getByLabel("Phone");
  await input.pressSequentially("1234567890");
  assert.equal(await input.inputValue(), "+1 (123) 456-7890");
  await input.evaluate(el => el.setSelectionRange(9, 9));
  await input.press("Backspace");
  assert.equal(await input.inputValue(), "+1 (124) 567-890");
  await page.evaluate(() => phone.set("+1 (987) 654-3210"));
  assert.equal(await page.evaluate(() => phone.raw), "9876543210");
});
