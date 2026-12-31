import assert from "node:assert/strict";
import { analyzePCM, encodeWav, encodeWavAsync } from "../renderer/index.js";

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

const samples = Float32Array.of(-0.5, 0.25, 0.5, 0);
const options = { sampleRate: 48000, channels: 2, normalize: true };
assert.deepEqual(analyzePCM(samples, 2), {
    frames: 2, peak: [0.5, 0.25], rms: [0.5, Math.sqrt(0.03125)]
});
const wave = encodeWav(samples, options);
const header = new TextDecoder().decode(wave.subarray(0, 44));
const view = new DataView(wave.buffer);
assert.equal(header.slice(0, 4), "RIFF");
assert.equal(header.slice(8, 16), "WAVEfmt ");
assert.equal(header.slice(36, 40), "data");
for (const [offset, expected] of [[4, 44], [16, 16], [24, 48000], [28, 192000], [40, 8]]) {
    assert.equal(view.getUint32(offset, true), expected);
}
for (const [offset, expected] of [[20, 1], [22, 2], [32, 4], [34, 16]]) {
    assert.equal(view.getUint16(offset, true), expected);
}
function pcm(bytes) {
    const view = new DataView(bytes.buffer);
    return Array.from({ length: (bytes.length - 44) / 2 }, (_, i) => view.getInt16(44 + 2 * i, true));
}
assert.deepEqual(pcm(wave), [-32768, 16384, 32767, 0]);
assert.deepEqual(pcm(encodeWav(Float32Array.of(0, 0), options)), [0, 0]);
assert.deepEqual(pcm(encodeWav(samples, { sampleRate: 8000, gain: 4 })), [-32768, 32767, 32767, 0]);
assert.throws(() => analyzePCM(Float32Array.of(1), 2), RangeError);
assert.throws(() => encodeWav(samples, { sampleRate: 0 }), RangeError);
assert.throws(() => encodeWav(samples, { ...options, gain: -1 }), RangeError);
assert.throws(() => analyzePCM(Float32Array.of(NaN)), RangeError);
assert.deepEqual(await encodeWavAsync(samples, options), wave);
assert.deepEqual([...samples], [-0.5, 0.25, 0.5, 0]);
await assert.rejects(encodeWavAsync(Float32Array.of(0, Infinity), options), /finite/);
