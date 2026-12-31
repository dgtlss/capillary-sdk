/// <reference path="ui.d.ts" />
declare function CapillarySwitch(host: HTMLElement, options: {
  label: string; name?: string; value?: string; checked?: boolean;
  disabled?: boolean; hint?: string;
  onChange?(checked: boolean): void;
}): CapillaryUI.Disposable & {
  readonly checked: boolean;
  set(checked: boolean): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
