/// <reference path="ui.d.ts" />
declare function CapillaryAlertDialog(host: HTMLElement, options: {
  title: string;
  label?: string;
  description: string;
  confirm?: string;
  cancel?: string;
  danger?: boolean;
  onConfirm?(): void;
  onCancel?(): void;
}): CapillaryUI.Disposable & {
  readonly trigger: HTMLButtonElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
};
