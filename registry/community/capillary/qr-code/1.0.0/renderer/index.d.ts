export interface QROptions {
  mask?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
}
export declare function matrix(text: string, options?: QROptions): boolean[][];
export declare function svg(text: string, options?: QROptions & { scale?: number }): string;
