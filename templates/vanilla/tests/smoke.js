const waitFor = async (condition, message) => {
  for (let i = 0; i < 150; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(message + " " + (document.querySelector("[role=alert]")?.textContent || ""));
};
const button = id => document.querySelector("#" + id);
const tally = value => document.querySelector("output").textContent === String(value)
  && document.querySelectorAll(".filled").length === value;

await waitFor(() => button("add")?.disabled === false, "Initial read failed");
if (!tally(0) || !button("undo").disabled) throw new Error("Expected an empty tally");
button("add").click();
await waitFor(() => tally(1), "Add failed");
button("undo").click();
await waitFor(() => tally(0), "Undo failed");
await capillary.invoke("add", 12);
await capillary.invoke("add", 1);
await waitFor(() => tally(12) && button("add").disabled, "Expected a full tally");
button("reset").click();
await waitFor(() => tally(0), "Reset failed");
button("add").click();
await waitFor(() => tally(1), "Add after reset failed");
await capillaryTest.menu("reset");
await waitFor(() => tally(0), "Menu reset failed");
return { tally: true, menu: true };
