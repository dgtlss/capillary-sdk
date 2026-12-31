/// <reference path="ui.d.ts" />
declare function CapillarySpinner(host: HTMLElement, options?: {
  label?: string; hideLabel?: boolean; size?: "small" | "medium" | "large";
}): CapillaryUI.Disposable & {
  readonly element: HTMLSpanElement;
  setLabel(label: string): void;
};
