# Binary buffers

Use a buffer for fixed-size columns, images or other large results. The [Waveform example](../examples/buffers/README.md) maps a packaged file and transfers 1,048,576 samples from Blood. Run `capillary smoke examples/buffers` from the SDK root to check the result in a real webview.

## Declare the layout and readers

Add a `buffers` object to `capillary.json`. Apps that omit it ship without the native reader or the renderer extension.

```json
{
  "buffers": {
    "labels": {
      "file": "data/labels.txt",
      "rows": 8,
      "columns": { "first": "u8", "second": "u8" },
      "windows": ["main"]
    },
    "wave": {
      "dynamic": true,
      "rows": 1048576,
      "columns": { "tick": "u32", "level": "u32" },
      "windows": ["main"]
    }
  }
}
```

Each entry has one source. A `file` is a project-relative regular file outside the web root. The builder rejects links, checks the exact byte count and packages a copy under a generated name. A `dynamic` buffer starts empty and holds the last successful publication until replacement or app exit. Set `windows` to the IDs of every window allowed to read the complete buffer. The native handler checks the requesting webview on every read, including direct fetches. No renderer input selects a filesystem path.

Use 1–64 buffers and 1–64 columns per buffer. Names start with an ASCII letter, followed by letters, digits, dots, underscores or hyphens, up to 64 characters total. Each column contains exactly `rows` values, with a positive row count.

| Type | JavaScript view | Bytes per value |
| --- | --- | --- |
| `u8`, `i8` | `Uint8Array`, `Int8Array` | 1 |
| `u16`, `i16` | `Uint16Array`, `Int16Array` | 2 |
| `u32`, `i32` | `Uint32Array`, `Int32Array` | 4 |
| `u64`, `i64` | `BigUint64Array`, `BigInt64Array` | 8 |
| `f32`, `f64` | `Float32Array`, `Float64Array` | 4, 8 |

Write little-endian data one complete column at a time in manifest order. Align each column start to its element width. With three rows of `u8` followed by three of `f64`, write the first three bytes, five padding bytes, then 24 bytes of doubles. No final padding or header is required. Initialize padding to zero since readers can inspect every byte.

## Publish from Blood

Grant the producing command separately in `Window.commands`. Return a single `capillary.buffer` reply from the command handler. The example's `generate` command writes two adjacent columns to a byte vector.

```blood
let rows = 1048576u64
let data = Vec.with_capacity<u8>(rows * 8)
for i in 0..rows { data.push_u32_le(i.to_u32()) }
for i in 0..rows { data.push_u32_le((i % 262144).to_u32()) }
return capillary.buffer("wave", move data)
```

The normal command reply contains the buffer name. The host accepts the bytes only for a dynamic slot of exactly the declared size. A rejected publication leaves the previous value intact. Keep buffer-producing replies separate from UI effects, state publications, command batches and compute jobs. Validate app state before mutating it as with other [commands](state.md#batch-commands).

## Read columns or a byte range

```js
const name = await capillary.invoke("generate", false);
const wave = await capillary.buffer(name);
const { tick, level } = wave.columns;
console.log(wave.rows, wave.byteLength, tick[42], level[42]);
console.assert(level.buffer === wave.bytes.buffer);

// Request only the last 32-bit value from the current native snapshot.
const tail = await capillary.buffer.read("wave", wave.byteLength - 4, 4);
console.log(new DataView(tail.buffer).getUint32(0, true));

// Decode both columns of the packaged 16-byte example file.
const labels = await capillary.buffer("labels");
console.log(new TextDecoder().decode(labels.columns.first));
```

Each call reads the latest snapshot when the host handles the request. All columns in one result share that snapshot. Separate reads may see different publications. Serialize writers when a particular operation must correspond to a particular result. For an existing result, use `level.subarray(start, end)` to create another view locally. Changing a typed array affects other views of that renderer result only. Release JavaScript references when finished.

For static typing include the SDK's `capillary.d.ts` and `buffer.d.ts` in the project. Merge the column types into the global interface and check the optional reader before use.

```ts
interface CapillaryBuffers {
  wave: { tick: Uint32Array; level: Uint32Array };
  labels: { first: Uint8Array; second: Uint8Array };
}
if (capillary.buffer) {
  capillary.buffer("wave").then(wave => console.log(wave.columns.level[0]));
}
```

## Bounds, ownership and copies

A single buffer can contain up to 64 MiB, including padding. All dynamic slots combined must also fit in 64 MiB. The host admits up to 16 simultaneous readers with a 128 MiB budget for mapped spans and pinned results. A range uses a nonnegative byte offset and a positive length, both safe integers within the declared layout. Even a short dynamic read pins its complete snapshot during transfer.

The host maps packaged resources read-only on demand. It copies a dynamic result once from the borrowed Blood slice into an immutable native snapshot. A replacement releases the previous snapshot as soon as its last native reader finishes. A live Blood code swap retains these snapshots. Restarting the process clears them.

The webview receives a local, uncached binary response with no base64 or JSON expansion. WKWebView and WebKitGTK receive native wrappers over the mapped or pinned memory. WebView2's memory stream copies the requested bytes. The webview can copy bytes internally during IPC and when creating the renderer's `ArrayBuffer`. Constructing the column views adds no further data copies. This API exposes no shared writable memory.

| Error | Cause |
| --- | --- |
| `forbidden` | Unknown buffer or missing reader grant |
| `invalid_argument` | Invalid range, invalid output name, empty output or unsupported combination of replies |
| `too_large` | Blood result exceeds 64 MiB |
| `bad_buffer` | Native publication failed, for example due to a missing slot or a size mismatch |
| `buffer_unavailable` | No publication yet, invalid file, busy reader budget or failed transfer |
| `protocol` | Response size differs from the requested length |
