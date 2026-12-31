/// <reference path="ui.d.ts" />
declare namespace CapillarySkeleton {
  interface Options {
    /** Loading status for screen readers. Pass an empty string for decorative placeholders. */
    label?: string;
    /** Between 1 and 100. Defaults to three lines. */
    lines?: number;
    avatar?: boolean;
  }
}
declare function CapillarySkeleton(host: HTMLElement, options?: CapillarySkeleton.Options): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  set(options: CapillarySkeleton.Options): void;
};
