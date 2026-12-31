# Waveform

This example generates 1,048,576 samples in Blood and plots four periods in a local canvas. Switch between sawtooth and triangle to replace the 8 MiB result. Each plot reads two `Uint32Array` columns backed by one renderer buffer. The labels come from a separate 16-byte mapped file.

From the SDK root run `./capillary dev examples/buffers`. Run `./capillary smoke examples/buffers` to check column alignment, aliasing, bounded ranges, immutable snapshots and invalid requests.

See [the schema](capillary.json), [Blood producer](src/main.blood), [renderer](web/wave.js) and [buffer guide](../../docs/buffers.md).
