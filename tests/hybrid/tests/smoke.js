const wait = async (predicate, message) => {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error(message);
};
for (const [id, value] of [["save", ""], ["query", "Crème 🌍"], ["name", "Alice"],
                           ["compact", "true"], ["sort", "Date"], ["folder", ""]]) {
  await capillaryTest.control("main", id, value);
  const expected = id + "=" + value;
  await wait(async () => await capillary.invoke("last") === expected &&
    document.querySelector("output").textContent === expected, "No native event for " + id);
}
await wait(async () => await capillaryTest.controlValue("main", "query") === "Inbox", "Missing native effect");
if (await capillary.invoke("last") !== "folder=") throw Error("Native effect caused a loop");
return {hybrid:true};
