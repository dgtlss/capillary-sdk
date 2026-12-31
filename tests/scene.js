const { host, scene } = await atlas;
const check = (ok, message) => { if (!ok) throw Error(message); };
const { backend, fallbackReason } = scene;
const names = { webgpu: "WebGPU", webgl2: "WebGL2", "2d": "Canvas 2D" };
const status = document.querySelector("#status");
check(status.textContent.startsWith(names[backend]), "Atlas backend label");
check(backend === "webgpu" ? fallbackReason === null : !!fallbackReason, "Missing fallback reason");
let deviceLoss = false;
const cx = host.clientWidth / 2, cy = host.clientHeight / 2;
scene.select(7, true);
await scene.draw(true);
check(scene.hit(cx, cy) === 7, "Webview hit");
if (backend === "webgpu") {
  check(scene.backend === backend && isSecureContext, "WebGPU draw failed");
  // Use the real device where the webview exposes the canvas configuration.
  const gpu = host.querySelector("canvas").getContext("webgpu");
  const device = gpu.getConfiguration?.()?.device;
  if (device) {
    device.destroy();
    await device.lost;
    deviceLoss = true;
    check(scene.backend !== "webgpu" && scene.fallbackReason.includes("lost"), "Device loss recovery");
    check(scene.selected === 7 && scene.hit(cx, cy) === 7, "Device loss reset camera");
    check(status.textContent.startsWith(names[scene.backend]), "Stale backend label");
    await scene.draw(true);
  }
}
if (scene.backend === "webgl2") {
  host.querySelector("canvas").dispatchEvent(new Event("webglcontextlost"));
  scene.draw();
  check(scene.backend === "2d" && scene.hit(cx, cy) === 7, "Lost context recovery");
}
scene.dispose();
check(!host.childElementCount, "Surface leaked");

// Sample the base canvas before presentation clears the drawing buffer.
// The middle of the gap must have a translucent link and no box fill.
for (const api of backend === "webgpu" ? ["webgpu", "webgl2"] : ["webgl2"]) {
  const view = await capillary.canvas.create(host, {
    count: 2, edges: [0, 1], xy: [0, 0, 300, 0], colors: ["#ff0000", "#00ff00"],
  }, { backend: api, antialias: true });
  check(view.backend === api || (api === "webgl2" && view.backend === "2d" && view.fallbackReason),
    "Requested GPU renderer unavailable");
  const sample = document.createElement("canvas").getContext("2d");
  const base = host.querySelector("canvas");
  function pixels(dx) {
    sample.clearRect(0, 0, 1, 5);
    const x = Math.floor((host.clientWidth/2 + dx) * base.width/host.clientWidth);
    const y = Math.floor((host.clientHeight/2 + 10) * base.height/host.clientHeight);
    sample.drawImage(base, x, y-2, 1, 5, 0, 0, 1, 5);
    return sample.getImageData(0, 0, 1, 5).data;
  }
  view.pan(0, 10);
  const done = view.draw(true);
  const link = pixels(0), left = pixels(-150 * view.scale), right = pixels(150 * view.scale);
  await done;
  check(link.some((v, i) => i%4 === 3 && v > 0 && v < 255), "Missing translucent link");
  check(left[0] > 250 && left[1] < 5 && left[3] === 255, "Missing red node");
  check(right[1] > 250 && right[0] < 5 && right[3] === 255, "Missing green node");
  view.dispose();
}

const graph = { count: 3, edges: [0, 1, 0, 2], xy: [-150, -80, -140, -75, 100, 50] };
let selected = null, activated = null;
const fallback = await capillary.canvas.create(host, graph, {
  backend: "2d",
  onSelect: i => { selected = i; },
  onActivate: i => { activated = i; },
});
check(fallback.backend === "2d" && fallback.fallbackReason === null, "Forced fallback");
const surface = host.firstElementChild;
fallback.select(0, true);
fallback.draw();
check(selected === 0 && fallback.hit(cx, cy) === 1, "Overlap paint order");
check(fallback.hit(cx-80*fallback.scale, cy) === 0, "Negative coordinate hit");
const canvas = host.querySelector("canvas:last-child");
const pixel = canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
check(pixel[3] === 255, "Fallback did not draw any content");
surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
check(activated === 0, "Keyboard activation");
const zoom = fallback.scale;
surface.dispatchEvent(new WheelEvent("wheel", { deltaY: -55, clientX: cx, clientY: cy + host.offsetTop }));
check(fallback.scale > zoom, "Wheel zoom");
surface.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
check(fallback.hit(cx + 48, cy) === 1, "Keyboard pan");
fallback.select(null);
check(selected === null, "Clear selection");
fallback.dispose();

for (const invalid of [{ count: 2, edges: [0, 2] }, { count: 1, edges: [], xy: [0] }]) {
  let rejected = false;
  try { await capillary.canvas.create(host, invalid); }
  catch (error) { rejected = error.code === "invalid_argument"; }
  check(rejected && !host.childElementCount, "Invalid graph accepted");
}
return { backend, fallbackReason, deviceLoss, fallback: true, keyboard: true, invalid: true };
