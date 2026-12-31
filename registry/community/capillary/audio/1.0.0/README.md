# Audio

Measure PCM levels and export a mono or stereo recording as 16-bit little-endian WAV bytes.

## Usage

```sh
./capillary add @capillary/audio --trust
```

```js
import { analyzePCM, encodeWavAsync } from "./capillary-plugins/@capillary/audio/index.js";

const samples = Float32Array.of(-0.25, 0.5, 0, 0.1);
const { peak, rms, frames } = analyzePCM(samples, 2);
const wav = await encodeWavAsync(samples, {
    sampleRate: 48000, channels: 2, normalize: true, gain: 0.9
});
const file = new Blob([wav], { type: "audio/wav" });
```

## Settings

No Capillary services or permissions are required. Supply interleaved finite `Float32Array` samples, typically in the range −1 to 1. `channels` defaults to 1. Stereo frames are ordered left, right. `analyzePCM` reports absolute peak and root mean square for each channel. Encoding requires `sampleRate` in integer Hz from 1 to 384000. `normalize` defaults to false. Enabling it divides by the largest absolute sample across all channels, leaving silence unchanged. A nonnegative linear `gain` (default 1) applies next, followed by clipping to −1 through 1.

## Limitations

Use 1 to 33,554,432 samples in complete frames. The encoder labels the supplied rate without resampling. It has no capture, playback or compressed audio decoder. Analysis runs synchronously. Worker encoding copies the input before transfer to preserve the caller’s samples.

`encodeWavAsync` uses a new module Web Worker for each call and transfers the result buffer back. It rejects if the host cannot load the worker. Use `encodeWav` for synchronous processing with the same inputs and result shape.

## Tests

From this directory run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 26 use `node tests/test.mjs`.
