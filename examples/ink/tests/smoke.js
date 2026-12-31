const $ = selector => document.querySelector(selector);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (pass, message) => { if (!pass) throw new Error(message); };
const until = async (predicate, message) => {
  for (let i = 0; i < 250; i++) {
    if (await predicate()) return;
    await wait(15);
  }
  throw new Error(message + ": " + $("#notice").textContent);
};
await until(() => document.body.dataset.loaded, "Library did not load");
// At fractional desktop scales WebKit rounds scrollWidth up and innerWidth down.
check(document.documentElement.scrollWidth <= innerWidth + 1, "Interface too wide");
check($("#export").getBoundingClientRect().right <= innerWidth + 1, "Toolbar overflow");
for (const control of document.querySelectorAll("#swatches input, #swatches button")) {
  const bounds = control.getBoundingClientRect();
  check(bounds.left >= -1 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1,
        "Clipped swatch control");
}
check(document.querySelectorAll(".ink input").length === 5, "Expected five editable colours");
check($("#swatches").matches('[role="group"][aria-label]'), "Swatches need a named group");
const input = $(".value input");
const before = input.value;
const palette = await capillary.invoke("palette.read");
check(before === palette.current.colours[0], "Initial snapshot mismatch");
input.value = "aa33b0";
input.dispatchEvent(new Event("change"));
await until(() => input.value === "#AA33B0", "Normalizing input failed");
$("#back").click();
await until(() => input.value === before, "Undo failed");
$("#forward").click();
await until(() => input.value === "#AA33B0", "Redo failed");
$("#save").click();
$("#saved-name").value = "Fieldwork ☀";
$("#name-form .primary").click();
await until(() => $("#save").classList.contains("saved"), "Save failed");
let entries = await capillary.store.get("library");
check(entries.length === 1 && entries[0].name === "Fieldwork ☀", "Native storage failed");
const css = await capillary.invoke("palette.css");
check(css.includes("--ink-1: #AA33B0;"), "Incorrect CSS");
const imported = await capillary.invoke("palette.import", css);
check(imported.current.colours[0] === "#AA33B0", "CSS round trip failed");
$("#random").click();
await until(() => input.value !== "#AA33B0", "Shuffle failed");
$("#library").click();
const saved = [...document.querySelectorAll("#palettes button")].find(b => b.textContent === "Fieldwork ☀");
check(saved, "Saved option missing");
saved.click();
await until(() => input.value === "#AA33B0", "Library selection failed");
$("#save").click();
$("#confirm-delete").click();
await until(async () => (await capillary.store.get("library")).length === 0, "Library deletion failed");
await capillary.store.set("scratch", { unicode: "Crème brûlée", values: [0, false, null, "🌎"] });
const scratch = await capillary.store.get("scratch");
check(scratch.values[3] === "🌎" && scratch.unicode === "Crème brûlée", "JSON store corrupted UTF-8");
const tooBig = await capillary.store.set("scratch", "é".repeat(262144)).then(() => false, e => e.code === "too_large");
check(tooBig && (await capillary.store.get("scratch")).unicode === scratch.unicode, "Oversized value replaced storage");
await capillary.store.remove("scratch");
check(await capillary.store.get("scratch") === null, "Remove failed");
await capillary.clipboard.writeText("Ink");
check(await capillary.clipboard.readText().then(() => false, e => e.code === "forbidden"), "Clipboard read unexpectedly permitted");
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Inspector failed to open")), 6000);
  capillary.once("contrast.ready", () => { clearTimeout(timer); resolve(); });
  $("#inspect").click();
});
$("#library").click();
$("#palettes button").click();
await until(() => input.value === before, "Collection selection failed");
const readInspector = selector => capillaryTest.read("contrast", selector);
await until(async () => (await readInspector("#normal")) === "Pass", "Inspector initially mismatched");
check((await capillaryTest.title("main")).endsWith("Golden hour"), "Window title out of sync");
input.value = palette.current.colours[4];
input.dispatchEvent(new Event("change"));
await until(async () => (await readInspector("#normal")) === "Fail", "Inspector missed live colour event");
await capillaryTest.click("contrast", "#swap");
await until(async () => (await readInspector("#foreground")) === "4", "Swap failed in second window");
$("#back").click();
await until(async () => (await readInspector("#normal")) === "Pass", "Inspector missed undo");
await capillaryTest.close("contrast");
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Inspector failed to reopen")), 6000);
  capillary.once("contrast.ready", () => { clearTimeout(timer); resolve(); });
  capillaryTest.menu("inspect").catch(reject);
});
await until(async () => (await readInspector("#foreground")) === "4", "Blood selection lost after reopening");
$("#notice").hidden = true;
$("#library").blur();
return { edit: true, undoRedo: true, library: true, css: true, inspector: true, reopen: true, liveEvent: true, clipboard: true };
