/// <reference path="ui.d.ts" />
declare function CapillaryPasswordInput(host: HTMLElement, options?: {
  label?: string; name?: string; value?: string; placeholder?: string;
  autocomplete?: "new-password" | "current-password" | "off";
  required?: boolean; disabled?: boolean; minLength?: number; maxLength?: number;
  strength?: boolean;
  onChange?(value: string): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: string;
  readonly visible: boolean;
  /** Local estimate from 0 (empty) through 4. */
  readonly strength: number;
  set(value: string): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
