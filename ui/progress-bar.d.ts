/// <reference path="ui.d.ts" />
declare function CapillaryProgressBar(host: HTMLElement, options?: {
  label?: string;
  /** Omit or pass null for indeterminate progress. */
  value?: number | null;
  /** Positive maximum, defaults to 100. */
  max?: number;
}): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  readonly value: number | null;
  readonly max: number;
  set(value: number | null, max?: number): void;
  setLabel(label: string): void;
};
