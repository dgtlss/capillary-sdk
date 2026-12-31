/// <reference path="ui.d.ts" />
declare namespace CapillaryNavigationMenu {
  interface Destination { id: string; label: string; href?: string }
  interface Section { label: string; children: readonly Destination[] }
}
declare function CapillaryNavigationMenu(host: HTMLElement, options: {
  label: string;
  items: readonly (CapillaryNavigationMenu.Destination | CapillaryNavigationMenu.Section)[];
  value?: string;
  onChange?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly value: string | undefined;
  select(id: string): boolean;
  close(): void;
};
