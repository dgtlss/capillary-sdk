/// <reference path="ui.d.ts" />
declare namespace CapillaryAccordion {
  interface Item { id: string; label: string; content: Node | string; disabled?: boolean }
}
declare function CapillaryAccordion(host: HTMLElement, options: {
  items: readonly CapillaryAccordion.Item[];
  expanded?: readonly string[]; multiple?: boolean;
  onChange?(expanded: string[]): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  readonly expanded: string[];
  toggle(id: string, expanded?: boolean): boolean;
};
