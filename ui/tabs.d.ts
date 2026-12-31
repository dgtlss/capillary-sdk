/// <reference path="ui.d.ts" />
declare namespace CapillaryTabs {
  interface Item {
    id: string; label: string; content: string | HTMLElement; closable?: boolean; dirty?: boolean;
  }
}
declare function CapillaryTabs(host: HTMLElement, options: {
  label: string; items: readonly CapillaryTabs.Item[]; value?: string;
  onChange?(id: string): void; onClose?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly value: string | undefined;
  select(id: string): boolean;
  close(id: string): boolean;
  add(item: CapillaryTabs.Item): void;
};
