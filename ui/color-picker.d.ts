/// <reference path="ui.d.ts" />
declare function CapillaryColorPicker(host: HTMLElement, options: {
  label: string; value: string; presets?: readonly string[];
  onChange?(hex: string): void;
}): CapillaryUI.Disposable & {
  readonly value: string; set(hex: string): void;
};
