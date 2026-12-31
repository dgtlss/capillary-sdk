/// <reference path="ui.d.ts" />
declare namespace CapillaryTimeline {
  interface Item {
    title: string; description?: string;
    /** Visible time and optional machine-readable timestamp. */
    time?: string; dateTime?: string;
    /** Extra text in a native disclosure. */
    detail?: string;
  }
}
declare function CapillaryTimeline(host: HTMLElement, options?: {
  label?: string; empty?: string; items?: readonly CapillaryTimeline.Item[];
}): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  set(items: readonly CapillaryTimeline.Item[]): void;
  /** Announce a new event and leave existing disclosures open. */
  append(item: CapillaryTimeline.Item): void;
};
