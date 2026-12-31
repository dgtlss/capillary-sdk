/// <reference path="ui.d.ts" />
declare function CapillaryCheckbox(host: HTMLElement, options: {
  label: string; name?: string; value?: string; checked?: boolean;
  disabled?: boolean; required?: boolean; hint?: string;
  onChange?(checked: boolean): void;
}): CapillaryUI.Disposable & {
  readonly checked: boolean;
  set(checked: boolean): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
