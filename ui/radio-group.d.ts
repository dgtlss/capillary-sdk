/// <reference path="ui.d.ts" />
declare function CapillaryRadioGroup(host: HTMLElement, options: {
  label: string; name?: string; value?: string;
  items: readonly CapillaryRadioGroup.Item[];
  disabled?: boolean; required?: boolean; hint?: string;
  onChange?(value: string): void;
}): CapillaryUI.Disposable & {
  readonly value: string | undefined;
  set(value: string | undefined): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};

declare namespace CapillaryRadioGroup {
  interface Item { value: string; label: string; disabled?: boolean }
}
