// The Python harness supplies mode and length, owns the files and measures RSS.
const $ = selector => document.querySelector(selector);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(predicate, message) {
  for (let i = 0; i < 800; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error(message + " " + $("#notice").textContent);
}
await until(() => document.body.dataset.loaded, "Not loaded");
check($("#name").textContent === "fixture.log", "Wrong file");
if (mode === "follow") {
  $("#follow").click();
  const appended = () => $("#rows").textContent.includes("APPENDED");
  const last = $("#rows").textContent;
  await until(() => appended() && $("#rows").textContent !== last, "Missed append");
  await until(() => $("#rows").textContent.includes("ROTATED") && !appended(), "Missed replacement");
  await until(() => $("#rows").textContent.includes("SHORT") && !$("#rows").textContent.includes("ROTATED"), "Missed truncation");
  $("#follow").click();
  check($("#follow").getAttribute("aria-pressed") === "false", "Pause failed");
  return { appended: true, rotated: true, truncated: true };
}

const view = (mode, at = 0) => capillary.invoke("trace.window", { mode, at });
check($("#rows").textContent.includes("FINAL-EVENT"), "Did not open at tail");
const head = await view("after");
check(head.size === length && !head.demo && head.rows[0].text === "HEAD", "Bad header");
check(head.rows[2].text === "invalid:�", "Invalid UTF-8");
$("#start").click();
await until(() => $("#rows").textContent.includes("<img"), "Head navigation");
check(!$("#rows img"), "Interpreted file as HTML");
if (mode === "sparse") {
  // Cancel through the real UI, then issue a new search while the old reply
  // may still be outstanding. Its result must not replace the new selection.
  const query = $("#query");
  query.value = "never-present";
  $("#next").click();
  await until(() => !$("#cancel").hidden, "Search did not start");
  $("#cancel").click();
  query.value = "BOUNDARY";
  $("#next").click();
  await until(() => $("mark")?.textContent === "BOUNDARY", "Search did not recover after cancellation");
  check($("#status").textContent.includes("2,097,148"), "Incorrect byte offset");
}
const t = performance.now();
for (let i = 0; i < 32; i++) {
  const pos = Math.floor((i * 17 % 32) * length / 32);
  const slice = await view("around", pos);
  check(slice.first <= pos && slice.last > pos, "Seek missed target");
  check(slice.rows.length <= 256 && slice.last - slice.first <= 32768, "Page exceeded bounds");
}
const seekMs = (performance.now() - t) / 32;
const step = (first, last, query, reverse = false) =>
  capillary.invoke("trace.search", { first, last, query, reverse });
const split = await step(0, length, "BOUNDARY");
check(split.found && split.at === 2097148, "Missed overlap");
const reverse = await step(0, 4194304, "BOUNDARY", true);
check(!reverse.found && reverse.next === 2097152, "Wrong reverse range");
const back = await step(0, reverse.next, "BOUNDARY", true);
check(back.found && back.at === split.at, "Missed reverse overlap");
const start = performance.now();
let first = 0, calls = 0;
for (;;) {
  const result = await step(first, length, "FINAL-EVENT");
  calls++;
  if (result.found) {
    check(result.at === length - 11, "Unexpected hit");
    break;
  }
  check(!result.done && result.next > first && result.next - first <= 2097152, "Scan range");
  first = result.next;
}
const scanMs = performance.now() - start;
return { bytes: length, calls, seekMeanMs: +seekMs.toFixed(3), scanMs: +scanMs.toFixed(2),
  logicalMiBPerSecond: Math.round(length / 1048576 * 1000 / scanMs) };
