/** Merge app-specific column types here, e.g. interface CapillaryBuffers { ticks: { price: Float64Array } } */
interface CapillaryBuffers {}
type CapillaryColumn = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array
  | Float32Array | Float64Array | BigInt64Array | BigUint64Array;
type CapillaryBufferName = keyof CapillaryBuffers extends never ? string : keyof CapillaryBuffers & string;
interface CapillaryBuffer<Name extends CapillaryBufferName> {
  readonly name: Name;
  readonly rows: number;
  readonly byteLength: number;
  readonly bytes: Uint8Array;
  readonly columns: Readonly<Name extends keyof CapillaryBuffers ? CapillaryBuffers[Name] : Record<string, CapillaryColumn>>;
}
interface CapillaryBufferReader {
  <Name extends CapillaryBufferName>(name: Name): Promise<CapillaryBuffer<Name>>;
  read(name: CapillaryBufferName, offset: number, length: number): Promise<Uint8Array>;
}
interface CapillaryDesktop {
  readonly buffer?: CapillaryBufferReader;
}
