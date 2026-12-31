/// <reference path="ui.d.ts" />
declare function CapillaryFieldset(host: HTMLElement, options: {
  legend: string; hint?: string; content?: Node | string; disabled?: boolean;
}): CapillaryUI.Disposable & {
  readonly element: HTMLFieldSetElement;
  readonly body: HTMLDivElement;
  readonly disabled: boolean;
  setDisabled(disabled: boolean): void;
  setContent(content: Node | string): void;
};
