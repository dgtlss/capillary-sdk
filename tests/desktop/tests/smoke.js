const check = (value, message) => { if (!value) throw new Error(message); };
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
const size = await capillaryTest.size("main");
check(size.width === 520 && size.height === 340, "Unexpected content size " + JSON.stringify(size));
const label = "Ready ☀";
await capillary.window.setTitle(label);
check(await capillaryTest.title("main") === label, "Native title not applied");
const error = await capillary.window.setTitle("one\ntwo").then(() => "allowed", cause => cause.code);
check(error === "invalid_argument" && await capillaryTest.title("main") === label, "Bad title changed the window");
const contents = "Copy this line.\nCrème brûlée. 🌍";
await capillary.clipboard.writeText(contents);
check(await capillary.clipboard.readText() === contents, "Text clipboard lost data");
await capillary.notifications.show("Smoke", "Host delivery suppressed in tests");
let denied;
for (let i = 0; i < 400 && !denied; i++) {
  denied = await capillaryTest.read("panel", "output").catch(() => "");
  if (!denied) await pause();
}
check(denied === "forbidden,forbidden", "Unexpected clipboard or notification permission in second window");
const fixed = await capillaryTest.size("panel");
check(fixed.width === 420 && fixed.height === 300, "Unexpected fixed size " + JSON.stringify(fixed));
await capillaryTest.click("panel", "button");
for (let i = 0; i < 200 && !await capillary.invoke("closed"); i++) await pause();
check(await capillary.invoke("closed") === 1, "Expected exactly one close event");
return { size, fixed, css: [innerWidth, innerHeight], clipboard: true, title: true, closed: true };
