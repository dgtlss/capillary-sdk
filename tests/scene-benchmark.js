// Run in the real desktop webview with capillary smoke examples/scene.
const { scene, graph, host } = await atlas;
if (graph.count !== 10000 || graph.edges.length !== 100000) throw Error("Benchmark size changed");
const cx = host.clientWidth / 2, cy = host.clientHeight / 2;
await scene.draw(true);
const backend = scene.backend;
const frames = 60;
const start = performance.now();
for (let i = 0; i < frames; i++) {
  scene.pan(i % 2 ? -4 : 4, 1);
  scene.zoom(i % 2 ? 1/1.02 : 1.02);
  await scene.draw(true);
}
const durationMs = performance.now() - start;
for (const index of [0, 5000, 9999]) {
  scene.select(index, true);
  if (scene.hit(cx, cy) !== index) throw Error("Focus mismatch");
  scene.zoom(1.2, cx, cy);
  scene.pan(-11, 12);
  if (scene.hit(cx-11, cy+12) !== index) throw Error("Camera mismatch");
}
const t = performance.now();
let hits = 0;
for (let i = 0; i < 10000; i++) if (scene.hit(cx-11, cy+12) === 9999) hits++;
const hitMs = performance.now() - t;
if (hits !== 10000) throw Error("Indexed hit failed");
scene.select(null);
scene.fit();
await scene.draw(true);
if (backend !== scene.backend) throw Error("Renderer changed during benchmark");
return { backend, fallbackReason: scene.fallbackReason, workers: scene.workers, nodes: graph.count, links: graph.edges.length/2,
  layoutMs: scene.layoutMs, frames, durationMs, msPerDraw: durationMs/frames, hits, hitMs };
