/// <reference path="ui.d.ts" />
declare namespace CapillaryBreadcrumb {
  interface Item { label: string; href?: string }
}
declare function CapillaryBreadcrumb(host: HTMLElement, options: {
  label?: string;
  items: readonly CapillaryBreadcrumb.Item[];
  onSelect?(item: CapillaryBreadcrumb.Item, index: number, event: MouseEvent): void;
}): CapillaryUI.Disposable & {
  readonly current: CapillaryBreadcrumb.Item | undefined;
  set(items: readonly CapillaryBreadcrumb.Item[]): void;
};
