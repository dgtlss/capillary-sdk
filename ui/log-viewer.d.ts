/** Classic global installed by capillary-ui/log-viewer.js. */
declare function CapillaryLogViewer(host: HTMLElement, options: CapillaryLogViewer.Options): CapillaryLogViewer.Log;

declare namespace CapillaryLogViewer {
  type Entry = string | { level?: "debug" | "info" | "warn" | "error"; message: string };
  interface Options {
    label: string;
    entries?: readonly Entry[];
    /** Maximum retained entries, from 1 to 250000. Defaults to 10000. */
    maxEntries?: number;
    tail?: boolean;
  }
  interface Log {
    readonly count: number;
    readonly matchCount: number;
    readonly tail: boolean;
    /** Updates counts immediately and batches rendering until the next animation frame. */
    append(input: Entry | readonly Entry[]): void;
    filter(text: string): void;
    setTail(enabled: boolean): void;
    clear(): void;
    destroy(): void;
  }
}
