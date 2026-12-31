const $ = selector => document.querySelector(selector);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(predicate, message) {
  for (let i = 0; i < 300; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw Error(message + " " + $("#notice span").textContent);
}
const click = id => $("#" + id).click();
await until(() => document.body.dataset.loaded, "Log failed to load");
const tail = await capillary.invoke("trace.window", { mode: "tail", at: 0 });
check(tail.last === tail.size && tail.last - tail.first <= 32768 && tail.rows.length <= 256, "Page bounds");
check(!("path" in tail), "Native path leaked");
check($("#name").textContent === tail.name, "Filename mismatch");
check(document.querySelectorAll(".row").length === tail.rows.length, "Row count mismatch");
check(document.documentElement.scrollWidth <= innerWidth + 1, "Overflow");
for (const button of document.querySelectorAll("button:not([hidden])")) {
  const rect = button.getBoundingClientRect();
  if (rect.width) check(rect.width >= 24 && rect.height >= 24 && rect.right <= innerWidth + 1, "Target " + button.id);
}
for (const name of ["drop", "files", "trace.open", "cap.dialog.openText"]) {
  const denied = await capillary.invoke(name, { path: "/private/example.log" }).then(() => false, () => true);
  check(denied, "Accepted " + name);
}
if (!tail.demo) return { file: true, bounded: true, rows: tail.rows.length };

check(!$("#hint").hidden && $("#errors span").textContent === "1 error", "Sample summary");
click("errors");
check($(".current.error").textContent.includes("Connection timeout"), "Jump to error");
click("start");
await until(() => $(".offset").textContent === "0", "Start failed");
click("after");
await until(() => $(".offset").textContent !== "0", "Next page failed");
click("before");
await until(() => $(".offset").textContent === "0", "Previous page failed");
await capillaryTest.menu("find");
const query = $("#query");
await until(() => document.activeElement === query, "Find shortcut");
function search(text) {
  query.value = text;
  query.dispatchEvent(new Event("input"));
  click("next");
}
search("payment");
await until(() => $("mark")?.textContent === "payment", "Find first");
const first = $(".current .offset").textContent;
click("next");
await until(() => $(".current .offset")?.textContent !== first, "Find next");
query.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true }));
await until(() => $(".current .offset")?.textContent === first, "Find previous");
search("· api");
await until(() => $("mark")?.textContent === "· api", "Unicode match");
search("never-present");
await until(() => $("#status").textContent === "No matches", "Missing result message");
click("wrap");
check($("main").classList.contains("wrap"), "Wrap failed");
click("wrap");
click("follow");
await until(() => $("#rows").textContent.includes("GET /api/orders/1843"), "Sample did not advance");
click("follow");
check($("#follow").getAttribute("aria-pressed") === "false", "Follow did not stop");
await capillaryTest.menu("demo");
await until(() => !$("#rows").textContent.includes("GET /api/orders/1843"), "Reset failed");
query.blur();
return { bounded: true, permissions: true, search: true, unicode: true, menus: true, follow: true };
