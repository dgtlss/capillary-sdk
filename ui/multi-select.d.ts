/// <reference path="ui.d.ts" />
declare function CapillaryMultiSelect(host: HTMLElement, options?: {
  label?: string; name?: string; placeholder?: string; value?: readonly string[];
  items?: readonly (string | CapillaryMultiSelect.Item)[];
  required?: boolean; disabled?: boolean;
  onChange?(value: string[]): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: string[];
  set(value: readonly string[]): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
declare namespace CapillaryMultiSelect {
  interface Item { id: string; label: string; keywords?: string; disabled?: boolean }
}
