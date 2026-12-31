const $ = selector => document.querySelector(selector);
const check = (ok, message) => { if (!ok) throw Error(message); };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, message) {
  for (let i = 0; i < 150; i++) {
    if (await predicate()) return;
    await wait(25);
  }
  throw Error(message + " " + $("#notice").textContent + " " + $("#state").textContent + " " + $("#filename").textContent + " " + $("#code").value.length + " " + $("#code").readOnly);
}
const press = (target, key, shiftKey = false) => target.dispatchEvent(new KeyboardEvent("keydown",
  {key, shiftKey, bubbles:true, cancelable:true}));
const click = id => $("#" + id).click();
function query(value) {
  $("#query").value = value;
  $("#query").dispatchEvent(new Event("input"));
}
await until(() => document.body.dataset.loaded, "Startup");
const code = $("#code"), demo = code.value;
check(demo.split("\n").length === 65592 && demo.includes("new Uint16Array"), "Missing terrain samples");
check($("#paint .kw") && $("#paint .num") && $("#symbols [aria-current] span").textContent === "sampleHeight", "Syntax or outline");
check($("#paint").children.length < 50 && $("#gutter").children.length < 50, "Offscreen syntax rows");
check(document.documentElement.scrollWidth <= innerWidth + 1 && $("footer").getBoundingClientRect().bottom <= innerHeight + 1, "Window overflow");
check(code.scrollHeight === 65592 * 23 + 32, "Mismatch between native editing lines and syntax layer");
click("terrain");
await until(() => $("#gutter .here")?.textContent === "32951", "Heightmap navigation");
check(code.scrollTop > 700000, "Editor did not move with the heightmap");
await capillaryTest.shortcut("l");
await until(() => document.activeElement === $("#query"), "Go to line shortcut");
query("65590"); press($("#query"), "Enter");
await until(() => $("#gutter .here")?.textContent === "65590", "End of file");
check(/^  \d+,$/.test(demo.slice(code.selectionStart).split("\n")[0]), "Jump missed last sample");
await capillaryTest.menu("find");
await until(() => !$("#bar").hidden && $("#query").placeholder === "Find in file", "Find menu");
query("ELEVATIONAT");
await until(() => $("#matches").textContent === "1 of 9" && $("mark"), "Find all");
const first = code.selectionStart;
press($("#query"), "Enter");
check(code.selectionStart > first && demo.slice(code.selectionStart, code.selectionEnd) === "elevationAt", "Find next");
press($("#query"), "Enter", true);
check(code.selectionStart === first, "Previous match");
click("case");
check($("#matches").textContent === "No matches", "Case toggle");
query("Math.floor(");
await until(() => $("#matches").textContent.includes("of 4"), "Literal search");
press($("#query"), "Escape");
check(document.activeElement === code && $("#bar").hidden, "Editor focus");
click("outline");
check($("aside").offsetWidth === 0, "Collapse outline");
click("outline");
$("#symbols button").click();
await until(() => $("#gutter .here")?.textContent === "4", "Outline navigation");
check(document.execCommand("insertText", false, "// unsaved\n"), "Native edit");
await until(() => !$("#dirty").hidden, "Missing modified flag");
click("new");
await until(() => capillaryTest.answer("main", false), "Discard prompt");
check(code.value.includes("// unsaved"), "Cancelled discard lost text");
check(document.execCommand("undo"), "Undo unavailable");
await until(() => code.value === demo && $("#dirty").hidden, "Undo");
await capillaryTest.useTestFile("main");
await capillaryTest.shortcut("s");
await until(() => $("#state").textContent === "Saved", "Save demo");
async function openTestFile(expected) {
  await capillaryTest.useTestFile("main");
  click("open");
  await until(() => $("#filename").textContent === "document.txt" && code.value === expected && !code.readOnly, "Import " + expected.length);
}
await openTestFile(demo);
check(!$("#tile").offsetWidth, "Stale preview");
check(await capillary.invoke("read", {id:1,offset:0}).then(() => false, () => true), "Read without pending file");

// Grow a real user-picked file past the text dialog limit. Put a UTF-8 scalar across a block boundary.
const expected = ("a".repeat(65535) + "\n").repeat(5) + "b".repeat(65533) + "\nb🌋\n" + demo + demo;
code.value = expected;
code.dispatchEvent(new Event("input"));
click("save");
await until(() => $("#dirty").hidden, "Chunked save");
click("new");
await until(() => $("#filename").textContent === "untitled.ts", "New");
await openTestFile(expected);
check(code.value.length > 1048576 && $("#paint").children.length < 50, "Large reopened file");
const fixture = "const title = '<b>café</b>';\r\n// original\r\n";
await capillaryTest.useTestFile("main");
check(await capillary.dialog.saveText("fixture.txt", fixture), "External change");
code.value = "overwritten";
code.dispatchEvent(new Event("input"));
click("save");
await until(() => $("#notice").textContent.includes("changed on disk"), "Missing conflict");
check(!$("#dirty").hidden && code.value === "overwritten", "Conflict lost edits");
click("new");
await until(() => capillaryTest.answer("main", true), "Confirm discard");
await until(() => $("#filename").textContent === "untitled.ts", "Failed to discard");
await openTestFile(fixture.replaceAll("\r\n", "\n"));
check($("#format").textContent === "CRLF" && !$("#paint b"), "CRLF or HTML injection");
code.focus();
code.setSelectionRange(0,0);
press(code, "Tab");
await until(() => code.value.startsWith("  const"), "Tab indentation");
click("save");
await until(() => $("#dirty").hidden && $("#state").textContent === "Saved", "Edit application");
await capillaryTest.useTestFile("main");
click("open");
await until(() => !code.readOnly && code.value.startsWith("  const") && $("#jump span").textContent === "Ln 1, Col 1", "Reopen CRLF");
check($("#format").textContent === "CRLF", "Changed line endings");
click("sample");
await until(() => $("#filename").textContent === "terrain.ts" && !code.readOnly, "Restore sample");
return {demoLines:65592, roundTripBytes:new TextEncoder().encode(expected).length, find:true, conflict:true, undo:true};
