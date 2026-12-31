/// <reference path="ui.d.ts" />
declare function CapillaryRangeSlider(host: HTMLElement, options: {
  label: string; labels?: readonly [string, string];
  /** A shared form name, or use names to submit the endpoints separately. */
  name?: string; names?: readonly [string, string];
  value?: readonly [number, number]; min?: number; max?: number; step?: number;
  disabled?: boolean; hint?: string;
  format?(value: number): string;
  onChange?(value: [number, number]): void;
}): CapillaryUI.Disposable & {
  readonly value: [number, number];
  set(value: readonly [number, number]): void;
  setDisabled(disabled: boolean): void;
  focus(index?: 0 | 1): void;
};
