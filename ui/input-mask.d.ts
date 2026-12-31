/// <reference path="ui.d.ts" />
declare function CapillaryInputMask(host: HTMLElement, options?: {
  label?: string; name?: string; value?: string; placeholder?: string;
  /** # accepts a digit, A an ASCII letter and * either. Other characters are literal. */
  mask?: string;
  autocomplete?: string; required?: boolean; disabled?: boolean;
  onChange?(value: string, raw: string): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  /** Formatted value submitted with the form. */
  readonly value: string;
  readonly raw: string;
  readonly complete: boolean;
  set(value: string): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
