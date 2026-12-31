// A two-minute sustained run in one real webview with a bounded number of requests in flight.
const started = performance.now();
let iterations = 0;
do {
  const input = "Entry " + iterations;
  await capillaryTest.control("main", "query", input);
  const expected = "query=" + input;
  const deadline = performance.now() + 5000;
  while (document.querySelector("output").textContent !== expected) {
    if (performance.now() > deadline) throw Error("Lost native event " + iterations);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const values = await Promise.all(Array.from({length: 32}, () => capillary.invoke("last")));
  if (values.some(value => value !== expected)) throw Error("Out-of-order reply");
  if (++iterations % 50 === 0) {
    await capillaryTest.control("main", "folder", "");
    while (await capillaryTest.controlValue("main", "query") !== "Inbox") {
      if (performance.now() > deadline) throw Error("Silent native update failed");
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
} while (performance.now() - started < 120000);
if (iterations < 100) throw Error("Too few completed cycles");
return { iterations, calls: iterations * 32 };
