const waitFor = async (condition, message) => {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(message);
};
await waitFor(() => document.querySelector("#more"), "Counter did not mount");
const output = document.querySelector("output");
const button = document.querySelector("#more");
await waitFor(() => !button.disabled, "Initial read failed: " + document.querySelector("[role=alert]").textContent);
const events = [];
const off = capillary.on("changed", n => events.push(n));
button.click();
await waitFor(() => output.value === "1" && events.includes(1), "No update or event after click");
off();
for (const [name, arg, expected] of [
  ["change", "wrong", "invalid_argument"],
  ["change", 200, "invalid_argument"],
  ["cap.clipboard.read", null, "forbidden"],
  ["cap.dialog.confirm", { title: "No", message: "", accept: "OK" }, "forbidden"],
  ["cap.store.set", {key: "counter", value: "1"}, "forbidden"],
  ["missing", null, "forbidden"],
]) {
  const code = await capillary.invoke(name, arg).then(() => "allowed", e => e.code);
  if (code !== expected) throw new Error(name + " gave " + code);
}
if (await capillary.invoke("read") !== 1) throw new Error("Invalid input changed Blood state");
await capillaryTest.menu("reset");
await waitFor(() => output.value === "0", "Native menu did not reset the counter");
button.click();
await waitFor(() => output.value === "1", "Increment before shortcut failed");
await capillaryTest.shortcut("r");
await waitFor(() => output.value === "0", "Shortcut did not reset the counter");
button.click();
await waitFor(() => output.value === "1", "Increment after menu failed");
document.querySelector("#reset").click();
await waitFor(() => output.value === "0", "Reset failed");
if (events.length !== 1) throw new Error("Unsubscribe failed");
const start = performance.now();
for (let i = 0; i < 100; i++) await capillary.invoke("read");
return { counter: true, menu: true, permissions: true, roundTripMs: (performance.now() - start) / 100 };
