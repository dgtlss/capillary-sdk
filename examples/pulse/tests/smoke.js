async function wait(check, message) {
  for (let i = 0; i < 150; i++) {
    try { if (await check()) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error(message);
}
const both = async text => document.querySelector("output").textContent === text &&
  await capillaryTest.read("display", "output") === text;
await wait(() => both("Planning"), "Missing initial state");
const votes = capillary.signal("votes");
await votes.ready;
let delta;
const stop = capillary.on("cap.state.votes", event => { delta = event; });
document.querySelector("#vote").click();
if (votes.value.count !== 1) throw Error("Missing optimistic vote");
await wait(async () => delta && await capillaryTest.read("display", "#count") === "1", "Vote did not propagate");
stop();
if (delta.base !== 1 || delta.version !== 2 || delta.patch !== '{"count":1}') throw Error("Expected a sparse vote");
votes.dispose();
const responses = await capillary.batch([["topic.set", "Review"], ["topic.set", 2], ["topic.read"]]);
if (!responses[0].ok || responses[1].ok || responses[2].value !== "Review") throw Error("Batch order");
await wait(() => both("Review"), "Shared state did not propagate");
await wait(async () => await capillaryTest.read("display", "#count") === "0", "Topic change did not reset votes");
if (capillary.app.platform !== "linux") {
  await wait(async () => await capillaryTest.controlValue("main", "topic") === "Review", "Missing binding");
  await capillaryTest.control("main", "topic", "Budget");
  await wait(() => both("Budget"), "Native edit did not propagate");
}
document.querySelector("#draft").click();
document.querySelector("input").value = "Wrap up";
document.querySelector("form").requestSubmit();
await wait(async () => await both("Wrap up") && document.querySelector("form").hidden, "Route or publish failed");
return {shared:true, batch:true};
