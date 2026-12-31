/** Classic global installed by capillary-ui/diff-viewer.js. */
declare function CapillaryDiffViewer(host: HTMLElement, options: CapillaryDiffViewer.Options): CapillaryDiffViewer.Viewer;

declare namespace CapillaryDiffViewer {
  interface Options {
    label: string;
    before: string;
    after: string;
  }
  interface Viewer {
    readonly added: number;
    readonly removed: number;
    readonly changeCount: number;
    /** True when the inputs exceed the comparison limits. Counts are then zero. */
    readonly limited: boolean;
    set(before: string, after: string): void;
    next(): void;
    previous(): void;
    destroy(): void;
  }
}
