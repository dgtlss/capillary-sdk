import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../renderer/scene.js", import.meta.url), "utf8");

// Exercise selection before a working GPU exists. The desktop smoke test
// covers the actual render pipelines, pixel values and device loss.
function install({ secure = true, available = true, adapter, context } = {}) {
  const attempts = [], canvases = [], requests = [];
  const noop = () => {};
  const document = {
    createElement() {
      return {
        style: {}, append: noop, setAttribute: noop, addEventListener: noop, remove: noop,
        clientWidth: 500, clientHeight: 300,
        getContext(api) {
          attempts.push(api);
          canvases.push(this);
          if (api === "2d") return { setTransform: noop, clearRect: noop, fillRect: noop };
          if (api === "webgpu") return context;
          return null;
        },
      };
    },
  };
  const gpu = {
    async requestAdapter(options) { requests.push(options); return adapter; },
    getPreferredCanvasFormat: () => "bgra8unorm",
  };
  const capillary = {
    async invoke() { return { xy: [0, 0], width: 168, height: 48, heads: [1], next: [0] }; },
  };
  vm.runInNewContext(source, {
    document, capillary, performance, AbortController, isSecureContext: secure,
    navigator: available ? { gpu } : {}, devicePixelRatio: 1, requestAnimationFrame: () => 1, cancelAnimationFrame: noop,
    ResizeObserver: class { observe() {} disconnect() {} },
  })(capillary);
  return {
    create: options => capillary.canvas.create(document.createElement(), { count: 1, edges: [] }, options),
    attempts, requests, canvases,
  };
}

test("an insecure scheme never probes WebGPU and still supports selection", async () => {
  const { create, attempts, requests } = install({ secure: false });
  const scene = await create({ backend: "webgpu" });
  assert.equal(scene.backend, "2d");
  assert.match(scene.fallbackReason, /secure context.*WebGL2/);
  assert.equal(scene.hit(250, 150), 0);
  assert.deepEqual(attempts, ["2d", "webgl2"]);
  assert.equal(requests.length, 0);
  scene.dispose();
});

test("explicit backends skip higher APIs and native API names are not accepted", async () => {
  const { create, attempts, requests } = install();
  const scene = await create({ backend: "2d" });
  assert.equal(scene.fallbackReason, null);
  assert.deepEqual(attempts, ["2d"]);
  scene.dispose();
  const gl = await create({ backend: "webgl2" });
  assert.equal(gl.fallbackReason, "WebGL2 unavailable");
  assert.equal(requests.length, 0);
  gl.dispose();
  await assert.rejects(create({ backend: "metal" }), /Unknown scene backend/);
});

test("a secure context can lack WebGPU or fail to create a device", async () => {
  const unavailable = install({ available: false });
  const first = await unavailable.create();
  assert.match(first.fallbackReason, /WebGPU unavailable/);
  assert.equal(unavailable.requests.length, 0);
  first.dispose();
  const adapter = { async requestDevice() { throw Error("device denied"); } };
  const denied = install({ adapter, context: {} });
  const second = await denied.create();
  assert.match(second.fallbackReason, /WebGPU initialization failed/);
  assert.deepEqual(denied.attempts, ["2d", "webgpu", "webgl2"]);
  second.dispose();
});

test("missing and fallback adapters do not claim WebGPU", async () => {
  for (const adapter of [null, { isFallbackAdapter: true }, { info: { isFallbackAdapter: true } }]) {
    const { create, attempts, requests } = install({ adapter });
    const scene = await create({ powerPreference: "low-power" });
    assert.equal(requests[0].powerPreference, "low-power");
    assert.deepEqual(attempts, ["2d", "webgl2"]);
    assert.match(scene.fallbackReason, adapter ? /fallback adapter/ : /No WebGPU adapter/);
    assert.equal(scene.backend, "2d");
    scene.dispose();
  }
});

test("configuration failure releases the device and retries on a fresh canvas", async () => {
  let destroyed = 0, unconfigured = 0;
  const adapter = { async requestDevice() {
    return { pushErrorScope() {}, destroy() { destroyed++; } };
  } };
  const context = {
    configure() { throw Error("unsupported canvas format"); },
    unconfigure() { unconfigured++; },
  };
  const { create, attempts, canvases } = install({ adapter, context });
  const scene = await create();
  assert.deepEqual(attempts, ["2d", "webgpu", "webgl2"]);
  assert.notEqual(canvases[1], canvases[2]);
  assert.equal(scene.backend, "2d");
  assert.match(scene.fallbackReason, /WebGPU initialization failed/);
  scene.dispose();
  assert.equal(destroyed, 1);
  assert.equal(unconfigured, 1);
});
