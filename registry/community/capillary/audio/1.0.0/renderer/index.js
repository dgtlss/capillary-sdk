function checkSamples(samples, channels) {
    if (channels !== 1 && channels !== 2) throw new RangeError("Expected one or two channels");
    if (!(samples instanceof Float32Array) || !samples.length || samples.length % channels !== 0 ||
        samples.length > 33554432) {
        throw new RangeError("Expected complete Float32 frames with 1 to 33,554,432 samples");
    }
}

export function analyzePCM(samples, channels = 1) {
    checkSamples(samples, channels);
    const frames = samples.length / channels;
    const peak = Array(channels).fill(0);
    const sums = Array(channels).fill(0);
    for (let i = 0; i < samples.length; i++) {
        const value = samples[i];
        if (!Number.isFinite(value)) throw new RangeError("Samples must be finite");
        const channel = i % channels;
        peak[channel] = Math.max(peak[channel], Math.abs(value));
        sums[channel] += value * value;
    }
    return { frames, peak, rms: sums.map(sum => Math.sqrt(sum / frames)) };
}

export function encodeWav(samples, { sampleRate, channels = 1, gain = 1, normalize = false }) {
    checkSamples(samples, channels);
    if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 384000) {
        throw new RangeError("Expected an integer sample rate between 1 and 384000 Hz");
    }
    if (!Number.isFinite(gain) || gain < 0) throw new RangeError("Expected finite nonnegative gain");
    if (typeof normalize !== "boolean") throw new TypeError("Expected a boolean for normalize");
    const peak = normalize ? Math.max(...analyzePCM(samples, channels).peak) : 1;
    const bytes = new Uint8Array(44 + samples.length * 2);
    const view = new DataView(bytes.buffer);
    const tag = (offset, value) => {
        for (let i = 0; i < 4; i++) bytes[offset + i] = value.charCodeAt(i);
    };
    tag(0, "RIFF");
    view.setUint32(4, bytes.length - 8, true);
    tag(8, "WAVE");
    tag(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // Linear PCM
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    tag(36, "data");
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
        if (!Number.isFinite(samples[i])) throw new RangeError("Samples must be finite");
        const value = Math.min(1, Math.max(-1, samples[i] / (peak || 1) * gain));
        view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
    }
    return bytes;
}

export async function encodeWavAsync(samples, options) {
    checkSamples(samples, options.channels ?? 1);
    const copy = new Float32Array(samples);
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    try {
        return await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => {
                if (data.error) reject(new Error(data.error));
                else resolve(data.result);
            };
            worker.onerror = event => reject(new Error(event.message || "Worker failed"));
            worker.onmessageerror = () => reject(new Error("Invalid worker response"));
            worker.postMessage([copy, options], [copy.buffer]);
        });
    } finally {
        worker.terminate();
    }
}
