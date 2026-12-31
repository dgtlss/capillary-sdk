const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async predicate => {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await wait(10);
  }
  throw new Error("Inspector did not update");
};
const check = (yes, message) => { if (!yes) throw new Error(message); };
const text = document.querySelector("#foreground");
const paper = document.querySelector("#background");
await until(() => document.body.dataset.ready);
check(document.documentElement.scrollWidth <= innerWidth + 1, "Inspector overflow");
check([text, paper].every(item => item.getBoundingClientRect().width >= 80), "Colour options too narrow");
check(capillary.window.id === "contrast", "Wrong test window");
check(text.options.length === 5 && text.value === "0" && paper.value === "4", "Incorrect initial colours");
const original = await capillary.invoke("contrast.read");
check(original.ratio > 7 && original.enhanced, "Expected high contrast");
document.querySelector("#swap").click();
await until(() => text.value === "4" && paper.value === "0");
const swapped = await capillary.invoke("contrast.read");
check(swapped.pair.foreground === 4 && swapped.ratio === original.ratio, "Swap not committed to Blood");
text.value = "0";
text.dispatchEvent(new Event("change"));
await until(() => document.querySelector("#normal").textContent === "Fail");
check(document.querySelector("#ratio").value === "1.00 : 1", "Wrong contrast");
check(await capillary.store.get("library").then(() => false, e => e.code === "forbidden"), "Unauthorized store access");
check(await capillary.invoke("palette.shuffle").then(() => false, e => e.code === "forbidden"), "Unauthorized mutation");
const reset = await capillary.invoke("contrast.set", { foreground: 0, background: 4 });
text.value = "0";
paper.value = "4";
paper.dispatchEvent(new Event("change"));
await until(() => document.querySelector("#normal").textContent === "Pass");
return { ratio: original.ratio, isolated: true, restore: reset.normal };
