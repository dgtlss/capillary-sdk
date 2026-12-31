const docs = capillary.search("docs");
const [graph, value, sum] = await Promise.all([
  capillary.canvas.create(document.querySelector("main"), {count: 2, edges: [0, 1]}),
  capillary.compute("echo", 13),
  capillary.dataset("values").sum("x"),
  capillary.invoke("points"),
  docs.index([{id: "one", text: "Hello"}]),
]);
const {x} = (await capillary.buffer("points")).columns;
const hits = await docs.query("hello");
graph.dispose();
if (hits.length !== 1 || hits[0].id !== "one" || value !== 13 || sum !== value || x[0] + x[1] !== value)
  throw Error("Concurrent engine results diverged");
return {value, sum, hits: hits.length};
