import assert from "node:assert/strict";
import { processImage, processImageAsync } from "../renderer/index.js";

// Adapt Node threads to the browser worker API and exercise the actual module.
import { Worker as Thread } from "node:worker_threads";
const boot = `
    import { parentPort, workerData } from "node:worker_threads";
    globalThis.self = { postMessage: (...args) => parentPort.postMessage(...args) };
    await import(workerData);
    parentPort.on("message", data => self.onmessage({ data }));
`;
globalThis.Worker = class extends Thread {
    constructor(url, options) {
        assert.equal(options.type, "module");
        super(new URL("data:text/javascript," + encodeURIComponent(boot)), { workerData: url.href });
        this.on("message", data => this.onmessage({ data }));
        this.on("error", error => this.onerror(error));
    }
};

const image = { width: 2, height: 2, data: new Uint8ClampedArray([
    255, 0, 0, 255, 0, 0, 255, 0,
    0, 255, 0, 255, 0, 0, 0, 255
]) };
const copy = processImage(image);
assert.deepEqual(copy, image);
assert.notEqual(copy.data, image.data);
const crop = { x: 0, y: 0, width: 2, height: 1 };
assert.deepEqual([...processImage(image, { crop, width: 1 }).data], [255, 0, 0, 128]);
assert.deepEqual([...processImage(image, { width: 1, height: 1 }).data], [85, 85, 0, 191]);
assert.deepEqual([...processImage(image, { crop: { x: 0, y: 1, width: 1, height: 1 },
    grayscale: true, width: 2 }).data], [182, 182, 182, 255, 182, 182, 182, 255]);
assert.throws(() => processImage(image, { width: 0 }), RangeError);
assert.throws(() => processImage(image, { width: 4097, height: 4096 }), RangeError);
assert.throws(() => processImage({ ...image, width: 3 }), TypeError);
assert.throws(() => processImage(image, { crop: { ...crop, x: 1 } }), RangeError);
const options = { width: 5, height: 3, grayscale: true };
assert.deepEqual(await processImageAsync(image, options), processImage(image, options));
assert.deepEqual(image, copy);
await assert.rejects(processImageAsync(image, { height: -1 }), /dimensions/);
