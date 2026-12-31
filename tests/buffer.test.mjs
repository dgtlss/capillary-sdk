import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = name => readFileSync(new URL("../renderer/" + name, import.meta.url), "utf8");
const schemas = [{
  name: "ticks", windows: ["main"], rows: 2, byteLength: 32,
  columns: [["constructor", "u8", 0], ["price", "f32", 4], ["timestamp", "u64", 16]],
}];

function load(fetch, window = "main", enabled = true) {
  const context = vm.createContext({ fetch });
  const buffer = enabled ? vm.runInContext(source("buffer.js"), context)(window, schemas) : undefined;
  vm.runInContext(source("bridge.js"), context)({ window, buffer, app: {}, transport: {} });
  return context.capillary;
}

function response(data, type = "application/octet-stream") {
  return { ok: true, headers: { get: () => type }, arrayBuffer: async () => data };
}

test("one binary read backs aligned typed views, including BigInts", async () => {
  const bytes = new ArrayBuffer(32);
  const values = new DataView(bytes);
  values.setFloat32(8, 12.5, true);
  values.setBigUint64(16, 9007199254740993n, true);
  let calls = 0;
  const { buffer } = load((path, options) => {
    calls++;
    assert.equal(path, "/.capillary-buffer/ticks/0/32");
    assert.equal(options.cache, "no-store");
    return response(bytes);
  });
  const result = await buffer("ticks");
  assert.equal(result.name, "ticks");
  assert.equal(result.rows, 2);
  assert.equal(result.byteLength, 32);
  assert.equal(result.columns.price[1], 12.5);
  assert.equal(result.columns.timestamp[0], 9007199254740993n);
  assert.equal(result.columns.constructor.buffer, bytes);
  assert.equal(result.bytes.buffer, bytes);
  assert.equal(result.columns.price.buffer, bytes);
  assert.equal(result.columns.timestamp.buffer, bytes);
  result.bytes[1] = 123;
  assert.equal(result.columns.constructor[1], 123);
  assert.equal(calls, 1);
  for (const item of [buffer, result, result.columns]) assert.ok(Object.isFrozen(item));
});

test("a range fetch transfers only its requested bytes", async () => {
  const bytes = new Uint8Array([22, 33]);
  const { buffer } = load(path => {
    assert.equal(path, "/.capillary-buffer/ticks/30/2");
    return response(bytes.buffer);
  });
  assert.deepEqual(Array.from(await buffer.read("ticks", 30, 2)), [22, 33]);
});

test("opt-in, grants and strict integer ranges precede transport", async () => {
  let reads = 0;
  const fetch = () => { reads++; };
  assert.equal("buffer" in load(fetch, "main", false), false);
  await assert.rejects(load(fetch, "guest").buffer("ticks"), { code: "forbidden" });
  const { buffer } = load(fetch);
  for (const name of [null, "../ticks", "ticks/0/2", "Ticks", "toString", ["ticks"]]) {
    await assert.rejects(buffer(name), { code: "forbidden" });
  }
  for (const [start, length] of [[32, 1], [-1, 1], [0, 33], [31, 2], [0, 0], [0, -1], [1.5, 1],
                                 [0, NaN], [0, Infinity], ["0", 1], [0, 1n], [Number.MAX_SAFE_INTEGER + 1, 1]]) {
    await assert.rejects(buffer.read("ticks", start, length), { code: "invalid_argument" });
  }
  assert.equal(reads, 0);
});

test("reject failed transfers, nonbinary responses and incorrect lengths", async () => {
  for (const fetch of [() => Promise.reject(new Error()), () => ({ ok: false }), () => response(null, "text/html")]) {
    await assert.rejects(load(fetch).buffer("ticks"), { code: "buffer_unavailable" });
  }
  for (const length of [0, 31, 33]) {
    const { buffer, CapillaryError } = load(() => response(new ArrayBuffer(length)));
    await assert.rejects(buffer("ticks"), error => error instanceof CapillaryError && error.code === "protocol");
  }
});
