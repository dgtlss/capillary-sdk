// The build supplies only numeric layouts, validated identifiers and grants.
((windowId, schemas) => (CapillaryError) => {
  "use strict";
  const types = {
    u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i16: Int16Array,
    u32: Uint32Array, i32: Int32Array, u64: BigUint64Array, i64: BigInt64Array,
    f32: Float32Array, f64: Float64Array,
  };
  const granted = new Map(schemas.filter(s => s.windows.includes(windowId)).map(s => [s.name, s]));

  function lookup(name) {
    const schema = granted.get(name);
    if (!schema) throw new CapillaryError("forbidden", "Buffer unavailable to this window.");
    return schema;
  }

  async function read(name, offset, length) {
    const { byteLength } = lookup(name);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) ||
        length < 1 || length > byteLength - offset) {
      throw new CapillaryError("invalid_argument", "Invalid buffer range.");
    }
    let data;
    try {
      const response = await fetch(`/.capillary-buffer/${name}/${offset}/${length}`, { cache: "no-store" });
      if (!response.ok || response.headers.get("Content-Type") !== "application/octet-stream") throw new Error();
      data = await response.arrayBuffer();
    } catch {
      throw new CapillaryError("buffer_unavailable", "Could not read this buffer.");
    }
    if (data.byteLength !== length) throw new CapillaryError("protocol", "Unexpected buffer length.");
    return new Uint8Array(data);
  }

  async function buffer(name) {
    const { rows, byteLength, columns: fields } = lookup(name);
    const bytes = await read(name, 0, byteLength);
    const columns = Object.create(null);
    for (const [key, type, offset] of fields) columns[key] = new types[type](bytes.buffer, offset, rows);
    return Object.freeze({ name, rows, byteLength, bytes, columns: Object.freeze(columns) });
  }

  return Object.freeze(Object.assign(buffer, { read }));
})
