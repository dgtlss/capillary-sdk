/// <reference path="ui.d.ts" />
declare function CapillaryDrawer(host: HTMLElement, options: {
  title: string;
  label?: string;
  side?: "start" | "end";
  dismiss?: string;
  items: readonly { id: string; label: string; hint?: string; disabled?: boolean }[];
  value?: string;
  onSelect?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly trigger: HTMLButtonElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  readonly value: string | undefined;
  select(id: string): boolean;
};
