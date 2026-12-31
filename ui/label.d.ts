/// <reference path="ui.d.ts" />
declare function CapillaryLabel(host: HTMLElement, options: {
  text: string; htmlFor: string;
  /** Shows a required hint. Set required on the control itself for native validation. */
  required?: boolean;
}): CapillaryUI.Disposable & {
  readonly element: HTMLLabelElement;
  set(text: string): void;
};
