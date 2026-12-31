/// <reference path="ui.d.ts" />
declare function CapillaryPopover(host: HTMLElement, options: {
  label: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
  title?: string;
  content: string | Node;
  dismiss?: string;
}): CapillaryUI.Disposable & {
  readonly trigger: HTMLButtonElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
};
