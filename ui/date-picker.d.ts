/// <reference path="ui.d.ts" />
/** Use ISO calendar dates or an empty string. Step is measured in days. */
declare function CapillaryDatePicker(host: HTMLElement, options: {
  label: string; name?: string; value?: string;
  min?: string; max?: string; step?: number | "any";
  disabled?: boolean; required?: boolean; hint?: string;
  onChange?(value: string): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: string;
  set(value: string): void;
  setDisabled(disabled: boolean): void;
  validate(): boolean;
  focus(): void;
};
