/** Classic global installed by capillary-ui/json-viewer.js. */
declare function CapillaryJsonViewer(host: HTMLElement, options: CapillaryJsonViewer.Options): CapillaryJsonViewer.Viewer;

declare namespace CapillaryJsonViewer {
  type Value = string | number | boolean | null | readonly Value[] | { readonly [key: string]: Value };
  interface Options {
    label: string;
    value: Value;
    /** Initially open the root. Defaults to true. */
    expanded?: boolean;
  }
  interface Viewer {
    readonly value: Value;
    set(value: Value, expanded?: boolean): void;
    collapse(): void;
    destroy(): void;
  }
}
