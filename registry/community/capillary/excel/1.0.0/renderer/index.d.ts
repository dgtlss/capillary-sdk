export type Cell = string | number | boolean | null | undefined;
export interface Worksheet {
  name: string;
  rows: readonly (readonly Cell[])[];
}
export declare function xlsx(sheets: readonly Worksheet[]): Uint8Array & { readonly buffer: ArrayBuffer };
