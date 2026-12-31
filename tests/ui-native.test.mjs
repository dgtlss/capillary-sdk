import assert from "node:assert/strict";
import { uiTest } from "./ui-browser.mjs";

uiTest("picker preserves text on cancellation and denial and keeps imported paths out of the renderer",
  ["file-picker"], async page => {
    await page.evaluate(() => {
      const host = document.getElementById("file-picker");
      window.changes = [];
      window.errors = [];
      window.calls = 0;
      window.capillary = { dialog: {
        async openText() {
          ++calls;
          if (calls === 1) return { name: "<draft>.md", text: "Hello" };
          if (calls === 2) return null;
          throw Object.assign(new Error("Permission denied"), { code: "forbidden" });
        },
        async importFile() { return true; },
      } };
      window.picker = CapillaryFilePicker(host, {
        onChange: value => changes.push(value), onError: error => errors.push(error.code),
      });
    });
    const open = page.getByRole("button", { name: "Open text file" });
    await open.press("Enter");
    await open.click();
    await open.click();
    assert.equal(await page.getByRole("status").innerText(), "<draft>.md");
    assert.equal(await page.getByRole("alert").innerText(), "Permission denied");
    assert.equal(await page.locator("input, draft").count(), 0);
    assert.deepEqual(await page.evaluate(() => [changes, errors]), [
      [{ mode: "text", name: "<draft>.md", text: "Hello" }], ["forbidden"],
    ]);
    await page.getByRole("button", { name: "Clear" }).press("Space");
    assert.equal(await open.evaluate(node => node === document.activeElement), true);
    assert.deepEqual(await page.evaluate(async () => {
      picker.destroy();
      const host = document.getElementById("file-picker");
      const importer = CapillaryFilePicker(host, { mode: "import" });
      await importer.open();
      const value = importer.value;
      importer.destroy();
      let resolve, requests = 0;
      const pending = CapillaryFilePicker(host, {
        dialog: { openText() { ++requests; return new Promise(done => { resolve = done; }); } },
        onChange: next => changes.push(next),
      });
      const first = pending.open();
      await pending.open();
      pending.destroy();
      resolve({ name: "late", text: "" });
      await first;
      return [value, requests, changes.at(-1), host.childElementCount];
    }), [{ mode: "import" }, 1, null, 0]);
  });

uiTest("browser picker and dropzone accept local files by keyboard and reject invalid drops atomically",
  ["file-picker", "dropzone"], async page => {
    await page.evaluate(() => {
      window.picker = CapillaryFilePicker(document.getElementById("file-picker"), { mode: "browser" });
      window.zone = CapillaryDropzone(document.getElementById("dropzone"), {
        accept: ".md, image/*", maxBytes: 4, onChange: files => files.pop(),
      });
    });
    for (const name of ["Choose file", "Choose files"]) {
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name, exact: true }).press("Enter");
      await (await chooser).setFiles({ name: "draft.MD", mimeType: "text/plain", buffer: Buffer.from("test") });
    }
    assert.deepEqual(await page.evaluate(async () => [picker.value.mode, await picker.value.file.text(),
      zone.files[0].name]), ["browser", "test", "draft.MD"]);
    const drop = (name, data) => page.evaluate(([name, data]) => {
      const root = document.querySelector(".cui-dropzone");
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["ok"], "photo.png", { type: "image/png" }));
      dataTransfer.items.add(new File([data], name));
      const send = type => root.dispatchEvent(new DragEvent(type, { dataTransfer, cancelable: true }));
      return [send("dragover"), send("drop"), zone.files.map(file => file.name)];
    }, [name, data]);
    assert.deepEqual(await drop("bad.txt", "no"), [false, false, ["draft.MD"]]);
    assert.match(await page.getByRole("alert").innerText(), /Unsupported/);
    assert.deepEqual(await drop("big.md", "longer"), [false, false, ["draft.MD"]]);
    assert.match(await page.getByRole("alert").innerText(), /size limit/);
    assert.deepEqual(await drop("<i>.md", "yes"), [false, false, ["photo.png", "<i>.md"]]);
    assert.equal(await page.locator("#dropzone i").count(), 0);
    await page.locator("#dropzone").getByRole("button", { name: "Clear" }).press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Choose files");
    assert.deepEqual(await page.evaluate(() => {
      picker.destroy();
      zone.destroy();
      return [zone.files.length, document.querySelectorAll("main > div > *").length];
    }), [0, 0]);
  });

uiTest("file browser uses only app-local listings and preserves previous rows on failed or stale requests",
  ["file-browser"], async page => {
    await page.evaluate(() => {
      window.paths = [];
      window.capillary = { fs: { async list(path) {
        paths.push(path);
        if (path === "blocked") throw new Error("Forbidden");
        if (path === "slow") return new Promise(resolve => { window.finish = resolve; });
        return path ? ["readme.md"] : ["Drafts"];
      } } };
      window.files = CapillaryFileBrowser(document.getElementById("file-browser"));
    });
    await page.getByRole("button", { name: "Open as folder" }).click();
    assert.equal(await page.evaluate(() => files.selected.path), "Drafts/readme.md");
    await page.getByRole("button", { name: "Up" }).click();
    assert.deepEqual(await page.evaluate(async () => {
      const stale = files.navigate("slow");
      await files.navigate("current");
      finish(["stale"]);
      await stale;
      await files.navigate("../outside");
      await files.navigate("/outside");
      await files.navigate("blocked");
      return [paths, files.path, files.selected.name, files.busy];
    }), [["", "Drafts", "", "slow", "current", "blocked"], "current", "readme.md", false]);
    assert.equal(await page.getByRole("alert").innerText(), "Forbidden");
    await page.evaluate(() => {
      files.destroy();
      window.files = CapillaryFileBrowser(document.getElementById("file-browser"), {
        list: path => path ? [{ name: "brief", kind: "file" }] : [{ name: "Docs", kind: "folder" }],
        onActivate: item => { window.activated = item.path; },
      });
    });
    const grid = page.getByRole("grid");
    await grid.press("Enter");
    await grid.press("Enter");
    assert.equal(await page.evaluate(() => window.activated), "Docs/brief");
    await page.evaluate(() => files.destroy());
    assert.equal(await grid.count(), 0);
  });

uiTest("path bar restores focus and keeps invalid edits and cancellations out of callbacks",
  ["path-bar"], async page => {
    await page.evaluate(() => {
      window.paths = [];
      window.bar = CapillaryPathBar(document.getElementById("path-bar"), {
        path: "Drafts/First", onChange: path => paths.push(path),
      });
    });
    await page.getByRole("button", { name: "Drafts" }).press("Enter");
    assert.equal(await page.locator("[aria-current=location]:focus").innerText(), "Drafts");
    const edit = page.getByRole("button", { name: "Edit path" });
    const field = page.getByRole("textbox");
    await edit.click();
    await field.fill("a/../b");
    await field.press("Enter");
    assert.equal(await field.getAttribute("aria-invalid"), "true");
    await field.press("Escape");
    assert.equal(await edit.evaluate(node => node === document.activeElement), true);
    await edit.press("Enter");
    await field.fill("Review/<img>");
    await field.press("Enter");
    assert.equal(await page.locator("img").count(), 0);
    assert.deepEqual(await page.evaluate(() => {
      bar.set("Archive");
      bar.destroy();
      return paths;
    }), ["Drafts", "Review/<img>"]);
  });

uiTest("menu and tray use declared IDs, support keyboard activation and unsubscribe on destroy",
  ["native-menu", "system-tray"], async page => {
    await page.evaluate(() => {
      window.actions = [];
      window.stops = [];
      window.capillary = { on(event, receive) {
        window.forward = receive;
        return () => stops.push(event);
      } };
      const items = [{ id: "new", label: "New" }, { id: "save", label: "Save" },
        { id: "close", label: "Close", disabled: true }];
      window.menu = CapillaryNativeMenu(document.getElementById("native-menu"), {
        label: "File", items, event: "appMenu", onAction: id => actions.push("menu-" + id),
      });
      window.tray = CapillarySystemTray(document.getElementById("system-tray"), {
        items, subscribe(receive) { window.dispatchTray = receive; return () => stops.push("tray"); },
        onAction: id => actions.push("tray-" + id),
      });
    });
    const trigger = page.getByRole("button", { name: "File" });
    await trigger.press("ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("s");
    await page.keyboard.press("Enter");
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
    await trigger.press("ArrowUp");
    await page.keyboard.press("Escape");
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    await trigger.click();
    await page.getByRole("button", { name: "New" }).click();
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.deepEqual(await page.evaluate(() => {
      for (const id of ["__proto__", "close", "new"]) forward(id);
      dispatchTray("close");
      dispatchTray("save");
      tray.setStatus("Saved");
      const state = [menu.lastId, tray.lastId, tray.status];
      menu.open();
      menu.destroy();
      tray.destroy();
      menu.destroy();
      tray.destroy();
      forward("save");
      dispatchTray("new");
      return [actions, stops, state, document.querySelectorAll("main > div > *").length];
    }), [["menu-save", "tray-new", "menu-new", "tray-save"], ["appMenu", "tray"], ["new", "save", "Saved"], 0]);
  });

uiTest("controls fit narrow forced-colors layouts and simultaneous menus keep independent state",
  ["file-picker", "dropzone", "file-browser", "path-bar", "native-menu", "system-tray"], async page => {
    await page.setViewportSize({ width: 240, height: 900 });
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await page.evaluate(() => {
      CapillaryUI.theme("dark", "windows");
      const host = name => document.getElementById(name);
      const extra = document.createElement("div");
      const items = [{ id: "save", label: "Save" }];
      host("native-menu").after(extra);
      const long = "project".repeat(18);
      window.components = [
        CapillaryFilePicker(host("file-picker")),
        CapillaryDropzone(host("dropzone")),
        CapillaryFileBrowser(host("file-browser"), { list: () => [long] }),
        CapillaryPathBar(host("path-bar"), { path: long }),
        CapillaryNativeMenu(host("native-menu"), { label: "First", items }),
        CapillaryNativeMenu(extra, { label: "Second", items }),
        CapillarySystemTray(host("system-tray"), { status: long }),
      ];
    });
    const first = page.getByRole("button", { name: "First" });
    const second = page.getByRole("button", { name: "Second" });
    assert.notEqual(await first.getAttribute("aria-controls"), await second.getAttribute("aria-controls"));
    await first.press("Enter");
    await page.keyboard.press("Tab");
    assert.equal(await second.evaluate(node => node === document.activeElement), true);
    await second.press("Enter");
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => {
      const result = [components[4].lastId ?? null, components[5].lastId, document.documentElement.scrollWidth];
      components.forEach(component => component.destroy());
      return result;
    }), [null, "save", 240]);
  });
