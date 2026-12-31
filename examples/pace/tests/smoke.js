const $ = selector => document.querySelector(selector);
const check = (pass, message) => { if (!pass) throw new Error(message); };
const until = async (condition, message) => {
  for (let i = 0; i < 180; ++i) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(message);
};
const input = $("#script"), pace = $("#speed"), copy = $("#copy");
const enter = value => {
  input.value = value;
  input.dispatchEvent(new Event("input"));
};
await until(() => !input.disabled, "Could not load the draft");
check(copy.disabled && document.activeElement === input, "Empty state or initial focus incorrect");
enter("red green blue");
enter("one\u00a0two\nthree\tfour five");
await until(() => $("#words").textContent === "5 words", "Word count did not refresh");
check($("#time").textContent === "0:02", "Wrong default time");
pace.focus();
check(document.activeElement === pace, "Speed is not focusable");
pace.value = "120";
pace.dispatchEvent(new Event("change"));
check(copy.disabled, "Outdated value could be copied");
await until(() => $("#time").textContent === "0:03", "Speed did not change duration");
copy.focus();
check(document.activeElement === copy, "Copy is not focusable");
await capillaryTest.shortcut("c", true);
await until(() => copy.textContent === "Copied", "Menu shortcut did not copy time");
const before = await capillary.invoke("draft.read");
const answer = async accept => {
  for (let i = 0; i < 100; i++) {
    if (await capillaryTest.answer("main", accept)) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error("Expected an open message panel");
};
const notice = capillary.dialog.message("Rehearsal", "A notice with 100% plain text.");
const code = await capillary.dialog.confirm("Overlapping?").then(() => "accepted", e => e.code);
check(code === "busy", "Concurrent message panel allowed");
await answer(true);
check(await notice === null, "Message reply should be null");
await capillaryTest.menu("clear");
await answer(false);
await until(() => document.activeElement === input, "Cancel did not restore focus");
check(input.value === before.text, "Cancel changed the script");
await capillaryTest.menu("clear");
await answer(true);
await until(() => input.value === "" && $("#words").textContent === "0 words", "Confirmed clear failed");
check((await capillary.invoke("draft.read")).text === "", "Cleared draft still in memory");
enter(before.text);
await until(() => !copy.disabled, "Could not restore draft");
enter("é".repeat(50001));
await until(() => !$("[role=alert]").hidden, "No size error");
check(copy.disabled && input.value.length === 50001, "Invalid script was cleared or copied");
check((await capillary.invoke("draft.read")).text === before.text, "Invalid edit replaced valid draft");
enter("When I was seven, my grandfather taught me to tell the time by the tide.\n\nAt half past six the harbour wall was a step. By eight it was an island. And by breakfast, only the gulls remembered where it had been.");
await until(() => $("[role=alert]").hidden && !copy.disabled, "Could not recover after edit");
input.focus();
input.setSelectionRange(0, 0);
input.scrollTop = 0;
check(document.documentElement.scrollWidth <= innerWidth + 1, "Controls too wide");
check(copy.getBoundingClientRect().bottom <= innerHeight + 1, "Copy button clipped");
check(input.getBoundingClientRect().height >= 54, "No room for the script");
return { time: $("#time").textContent, words: $("#words").textContent, menu: true, dialogs: true, recovery: true };
