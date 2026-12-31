/// <reference path="ui.d.ts" />
declare function CapillaryOtpInput(host: HTMLElement, options?: {
  label?: string; name?: string; value?: string; required?: boolean; disabled?: boolean;
  /** Number of digits, 1–12. Defaults to 6. */
  length?: number;
  onChange?(value: string): void;
  onComplete?(value: string): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  readonly value: string;
  readonly complete: boolean;
  set(value: string): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
