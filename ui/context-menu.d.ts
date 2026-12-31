/// <reference path="ui.d.ts" />
declare function CapillaryContextMenu(host: HTMLElement, options: {
  label: string;
  trigger?: string;
  target?: HTMLElement;
  items: readonly { label: string; hint?: string; disabled?: boolean; run(): void }[];
}): CapillaryUI.Disposable & { open(): void; close(): void };
