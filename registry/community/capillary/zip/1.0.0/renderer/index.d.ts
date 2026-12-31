export interface ZipFile {
  name: string;
  data: string | Uint8Array;
}
export declare function zip(files: readonly ZipFile[]): Uint8Array & { readonly buffer: ArrayBuffer };
