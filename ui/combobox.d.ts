/// <reference path="ui.d.ts" />
declare function CapillaryCombobox(host: HTMLElement, options: {
  label: string;
  placeholder?: string;
  items: readonly CapillaryCombobox.Item[];
  value?: string;
  onChange?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly value: string | undefined;
  select(id: string): boolean;
  set(items: readonly CapillaryCombobox.Item[]): void;
};

declare namespace CapillaryCombobox {
  interface Item { id: string; label: string; disabled?: boolean; keywords?: string }
}
