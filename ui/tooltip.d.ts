/// <reference path="ui.d.ts" />
declare function CapillaryTooltip(host: HTMLElement, options: {
  label: string;
  side?: "top" | "bottom";
  text: string;
  delay?: number;
}): CapillaryUI.Disposable & {
  readonly trigger: HTMLButtonElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  setText(value: string): void;
};
