/// <reference path="ui.d.ts" />
/** Amounts are in major currency units. Empty or unparseable edits read as null. */
declare function CapillaryCurrencyInput(host: HTMLElement, options: {
  label: string; name?: string; currency: string; locale?: string;
  value?: number | null; min?: number; max?: number;
  disabled?: boolean; required?: boolean; hint?: string;
  onChange?(value: number | null): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: number | null;
  set(value: number | null): void;
  setDisabled(disabled: boolean): void;
  validate(): boolean;
  focus(): void;
};
