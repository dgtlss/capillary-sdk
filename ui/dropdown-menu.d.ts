/// <reference path="ui.d.ts" />
declare function CapillaryDropdownMenu(host: HTMLElement, options: {
  label: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
  items: readonly { label: string; hint?: string; disabled?: boolean; run(trigger: HTMLButtonElement): void }[];
}): CapillaryUI.Disposable & {
  readonly trigger: HTMLButtonElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
};
