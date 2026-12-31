import assert from "node:assert/strict";
import { uiTest } from "./ui-browser.mjs";

uiTest("Avatar falls back to initials and shortcut names follow the local platform", ["avatar", "kbd"], async page => {
  await page.evaluate(() => {
    const host = document.getElementById("kbd");
    CapillaryUI.theme("light", "macos", host);
    window.profile = CapillaryAvatar(document.getElementById("avatar"), {
      name: "Hana Ji Lee", status: "online", src: "data:image/png,broken",
    });
    window.keys = CapillaryKbd(host, { shortcut: "Mod+Shift+P" });
  });
  const avatar = page.getByRole("img", { name: "Hana Ji Lee — online" });
  await avatar.waitFor();
  await avatar.locator("img").waitFor({ state: "detached" });
  assert.equal(await avatar.innerText(), "HL");
  const caps = page.locator(".cui-kbd kbd");
  assert.deepEqual(await caps.allTextContents(), ["⌘", "⇧", "P"]);
  assert.match(await page.locator("#kbd").ariaSnapshot(), /Command plus Shift plus P/);
  await page.evaluate(() => {
    CapillaryUI.theme("dark", "windows", document.getElementById("kbd"));
    profile.set({ name: "Ren", initials: "RN", src: "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=" });
  });
  await page.locator(".cui-avatar img").waitFor({ state: "visible" });
  assert.deepEqual(await caps.allTextContents(), ["Ctrl", "Shift", "P"]);
  await page.evaluate(() => {
    profile.set({ name: "<img>", initials: "RN" });
    keys.set(["Mod", "+"]);
  });
  assert.equal(await page.locator(".cui-avatar img").count(), 0);
  assert.equal(await page.getByRole("img", { name: "<img>" }).innerText(), "RN");
  assert.deepEqual(await caps.allTextContents(), ["Ctrl", "+"]);
  await page.evaluate(() => {
    keys.destroy();
    profile.destroy();
    CapillaryUI.theme("light", "macos", document.getElementById("kbd"));
  });
  assert.equal(await page.locator("main > div > *").count(), 0);
  assert.equal(await page.evaluate(() => keys.element.querySelector("kbd").textContent), "Ctrl");
});

uiTest("Alert and empty state actions preserve focus and detach on destroy", ["alert", "empty-state"], async page => {
  await page.evaluate(() => {
    const before = document.createElement("button");
    before.textContent = "Before";
    document.querySelector("main").prepend(before);
    before.focus();
    window.events = [];
    window.notice = CapillaryAlert(document.getElementById("alert"), {
      tone: "danger", title: "Upload failed", message: "<img>", dismissible: true,
      onDismiss() { events.push("dismiss"); },
      action: { label: "Retry", run() { events.push("retry"); } },
    });
    window.blank = CapillaryEmptyState(document.getElementById("empty-state"), {
      icon: "search", title: "No results",
      action: { label: "Reset", run(state) { state.set({ title: "Inbox empty" }); } },
    });
  });
  assert.match(await page.getByRole("alert").textContent(), /Upload failed<img>/);
  assert.equal(await page.locator("img").count(), 0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Before");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await page.getByRole("status").textContent(), "Inbox empty");
  assert.equal(await page.locator(".cui-empty-state:focus").count(), 1);
  await page.evaluate(() => {
    notice.dismiss();
    notice.show();
    notice.element.querySelector("button").focus();
    notice.set({ tone: "success", title: "Saved" });
  });
  assert.equal(await page.locator(".cui-alert:focus").count(), 1);
  assert.match(await page.locator("#alert [role=status]").textContent(), /Saved/);
  await page.evaluate(() => {
    const action = { label: "Again", run() { events.push("unexpected"); } };
    notice.set({ message: "Ready", action });
    blank.set({ title: "Ready", action });
    for (const control of [notice, blank]) {
      const button = control.element.querySelector("button");
      control.destroy();
      button.click();
    }
  });
  assert.deepEqual(await page.evaluate(() => events), ["retry", "dismiss"]);
  assert.equal(await page.locator("main > div > *").count(), 0);
});

uiTest("Loading indicators respect reduced motion and announce progress milestones",
  ["skeleton", "spinner", "progress-bar"], async page => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
      window.placeholder = CapillarySkeleton(document.getElementById("skeleton"), { avatar: true, lines: 4 });
      window.ring = CapillarySpinner(document.getElementById("spinner"), { hideLabel: true });
      window.bar = CapillaryProgressBar(document.getElementById("progress-bar"), { label: "Sync" });
      placeholder.set({ label: "Loading cards", lines: 2 });
      ring.setLabel("Looking for updates");
    });
    assert.equal(await page.locator("#skeleton [role=status]").textContent(), "Loading cards");
    assert.equal(await page.locator("#skeleton [aria-hidden] > span").count(), 2);
    assert.equal(await page.locator("#spinner [role=status]").textContent(), "Looking for updates");
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    const track = page.getByRole("progressbar", { name: "Sync" });
    const live = page.locator("#progress-bar [role=status]");
    assert.equal(await track.getAttribute("aria-valuenow"), null);
    await page.evaluate(() => bar.set(4, 20));
    assert.equal(await track.getAttribute("aria-valuemax"), "20");
    assert.equal(await live.textContent(), "Sync — 20% reached");
    await page.evaluate(() => bar.set(5));
    assert.equal(await track.getAttribute("aria-valuenow"), "5");
    assert.equal(await live.textContent(), "Sync — 20% reached");
    await assert.rejects(page.evaluate(() => bar.set(21)), /progress/);
    await assert.rejects(page.evaluate(() => bar.set(0, 0)), /maximum/);
    assert.deepEqual(await page.evaluate(() => [bar.value, bar.max]), [5, 20]);
    await page.evaluate(() => bar.set(20));
    assert.equal(await live.textContent(), "Sync — 100% reached");
    await page.evaluate(() => { bar.setLabel("Upload"); bar.set(null); });
    assert.equal(await page.getByRole("progressbar", { name: "Upload" }).getAttribute("aria-valuenow"), null);
    assert.equal(await live.textContent(), "Upload — In progress");
    await page.evaluate(() => { placeholder.destroy(); ring.destroy(); bar.destroy(); });
    assert.equal(await page.locator("main > div > *").count(), 0);
  });

uiTest("Status actions and timeline disclosures work by keyboard in narrow layouts",
  ["status-bar", "timeline"], async page => {
    await page.setViewportSize({ width: 200, height: 680 });
    await page.emulateMedia({ forcedColors: "active" });
    await page.evaluate(() => {
      window.footer = CapillaryStatusBar(document.getElementById("status-bar"), {
        message: "Saved", items: [{ label: "UTF-8" }, { label: "Count", run(bar) {
          bar.setMessage("1,240 words");
          bar.setItems([{ label: "UTF-8" }, { label: "Close", run() { bar.setMessage("Closed"); } }]);
        } }],
      });
      window.historyView = CapillaryTimeline(document.getElementById("timeline"), {
        label: "History", items: [{ title: "Draft", time: "Today", dateTime: "2026-04-20", detail: "Notes" }],
      });
    });
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    assert.equal(await page.locator("#status-bar [role=status]").textContent(), "1,240 words");
    assert.equal(await page.locator("#status-bar button:focus").textContent(), "Close");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("details[open]").count(), 1);
    await page.evaluate(() => historyView.append({ title: "Published", description: "<b>" + "A".repeat(80) }));
    assert.equal(await page.locator("summary:focus").count(), 1);
    assert.equal(await page.locator("details[open]").count(), 1);
    assert.equal(await page.getByRole("list", { name: "History" }).getByRole("listitem").count(), 2);
    assert.equal(await page.locator("time").getAttribute("datetime"), "2026-04-20");
    assert.match(await page.locator("#timeline [role=status]").textContent(), /^Published — <b>/);
    assert.equal(await page.locator("#timeline b").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.evaluate(() => historyView.set([]));
    assert.equal(await page.getByText("No activity yet").isVisible(), true);
    assert.equal(await page.locator("ol:focus").count(), 1);
    await page.evaluate(() => {
      const button = footer.element.querySelector("button");
      footer.destroy();
      button.click();
      historyView.destroy();
    });
    assert.equal(await page.evaluate(() => footer.message), "1,240 words");
    assert.equal(await page.locator("main > div > *").count(), 0);
  });
