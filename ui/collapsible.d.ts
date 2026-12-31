/// <reference path="ui.d.ts" />
declare function CapillaryCollapsible(host: HTMLElement, options: {
  label: string; content?: Node | string; open?: boolean; onChange?(open: boolean): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  readonly body: HTMLDivElement;
  readonly open: boolean;
  setContent(content: Node | string): void;
  setOpen(open: boolean): void;
  toggle(): void;
  focus(): void;
};
