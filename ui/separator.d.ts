/// <reference path="ui.d.ts" />
declare function CapillarySeparator(host: HTMLElement, options?: {
  orientation?: "horizontal" | "vertical"; label?: string; decorative?: boolean;
}): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  readonly orientation: "horizontal" | "vertical";
  setOrientation(orientation: "horizontal" | "vertical"): void;
};
