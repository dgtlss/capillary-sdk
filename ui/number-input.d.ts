/// <reference path="ui.d.ts" />
/** The empty value is null. */
declare function CapillaryNumberInput(host: HTMLElement, options: {
  label: string; name?: string; value?: number | null;
  min?: number; max?: number; step?: number | "any";
  disabled?: boolean; required?: boolean; hint?: string;
  onChange?(value: number | null): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: number | null;
  set(value: number | null): void;
  setDisabled(disabled: boolean): void;
  validate(): boolean;
  focus(): void;
};
