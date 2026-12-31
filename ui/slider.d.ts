/// <reference path="ui.d.ts" />
declare function CapillarySlider(host: HTMLElement, options: {
  label: string; name?: string; min?: number; max?: number; step?: number; value?: number;
  disabled?: boolean; hint?: string;
  onChange?(value: number): void;
}): CapillaryUI.Disposable & {
  readonly value: number;
  set(value: number): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
