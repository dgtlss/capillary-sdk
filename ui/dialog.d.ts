/// <reference path="ui.d.ts" />
declare function CapillaryDialog(host: HTMLElement, options: {
  title: string;
  label?: string;
  content: string | Node;
  dismiss?: string;
}): CapillaryUI.Disposable & {
  readonly trigger: HTMLButtonElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
};
