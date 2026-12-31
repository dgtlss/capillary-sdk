const button = document.querySelector("button");
for (let i = 0; i < 200 && button.disabled; i++) await new Promise(resolve => setTimeout(resolve, 15));
if (button.disabled || button.textContent !== "Show triangle") throw new Error(document.querySelector("output").value);
const { bytes, rows, columns: { tick, level } } = await capillary.buffer("wave");
if (rows !== 1048576 || bytes.byteLength !== 8388608 || !(tick instanceof Uint32Array) ||
    tick.buffer !== bytes.buffer || level.buffer !== bytes.buffer || level.byteOffset !== 4194304 ||
    tick[rows - 1] !== rows - 1 || level[131072] !== 131072) throw new Error("Invalid columns");
level[0] = 255;
if (bytes[level.byteOffset] !== 255) throw new Error("Detached view");
const sample = await capillary.buffer.read("wave", level.byteOffset, 4);
if (sample.length !== 4 || sample[0] !== 0) throw new Error("Renderer changed native bytes");
const label = await capillary.buffer.read("labels", 9, 7);
if (new TextDecoder().decode(label) !== "riangle") throw new Error("Invalid file range");
await capillary.invoke("generate", true);
const next = await capillary.buffer("wave");
if (next.columns.level[131072] !== 262144 || level[131072] !== 131072) throw new Error("Snapshot replaced in place");
for (const [key, start, length, code] of [
  ["labels", 0, 17, "invalid_argument"], ["labels", -1, 1, "invalid_argument"],
  ["unknown", 0, 1, "forbidden"], ["../wave", 0, 1, "forbidden"],
]) {
  if (await capillary.buffer.read(key, start, length).then(() => "allowed", e => e.code) !== code)
    throw new Error("Invalid range allowed");
}
for (const path of ["/Buffer0.bin", "/.capillary-buffer/labels/9/8", "/.capillary-buffer/wave/0/0"]) {
  if (await fetch(path).then(r => r.ok, () => false)) throw new Error("Direct fetch allowed " + path);
}
return { rows, bytes: bytes.byteLength, mapped: true, range: true, snapshot: true };
