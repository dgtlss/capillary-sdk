/// <reference path="ui.d.ts" />
declare function CapillaryTagsInput(host: HTMLElement, options?: {
  label?: string; name?: string; placeholder?: string; value?: readonly string[];
  required?: boolean; disabled?: boolean;
  onChange?(value: string[]): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: string[];
  set(value: readonly string[]): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
