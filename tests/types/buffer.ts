/// <reference path="../../renderer/capillary.d.ts" />
/// <reference path="../../renderer/buffer.d.ts" />
interface CapillaryBuffers {
  wave: { tick: Uint32Array; level: Uint32Array };
}
if (capillary.buffer) {
  const bytes: Promise<Uint8Array> = capillary.buffer.read("wave", 0, 4);
  capillary.buffer("wave").then(view => {
    const ticks: Uint32Array = view.columns.tick;
    // @ts-expect-error Unknown column
    const price = view.columns.price;
  });
  // @ts-expect-error Undeclared buffer
  capillary.buffer("missing");
}
