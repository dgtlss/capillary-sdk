export interface CSVOptions {
  delimiter?: string;
}
export type Field = string | number | boolean | null;
export declare function parse(text: string, options?: CSVOptions): string[][];
export declare function stringify(
  rows: readonly (readonly Field[])[],
  options?: CSVOptions & { newline?: "\n" | "\r\n" }
): string;
