/// <reference path="ui.d.ts" />
declare function CapillaryAutocomplete(host: HTMLElement, options?: {
  label?: string; name?: string; placeholder?: string; value?: string; items?: readonly string[];
  required?: boolean; disabled?: boolean;
  onChange?(value: string): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: string;
  set(value: string): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
