/// <reference path="../../renderer/capillary.d.ts" />
async function attachScene(host: HTMLElement) {
  if (!capillary.canvas) return;
  const scene = await capillary.canvas.create(host, { count: 2, edges: [0, 1] }, {
    backend: "webgpu",
    powerPreference: "high-performance",
    onBackendChange(backend, reason) { host.title = backend + reason; },
    onSelect(index) { host.title = index === null ? "" : index.toFixed(); },
  });
  scene.select(scene.hit(8, 9), true);
  await scene.draw(true);
  const current: CapillarySceneBackend = scene.backend;
  host.title = scene.fallbackReason ?? current;
  // @ts-expect-error scene IDs are dense numeric indices
  scene.select("12");
  scene.dispose();
}
