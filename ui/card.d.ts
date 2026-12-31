/// <reference path="ui.d.ts" />
declare function CapillaryCard(host: HTMLElement, options?: {
  title?: string; description?: string; content?: Node | string; footer?: Node | string;
}): CapillaryUI.Disposable & {
  readonly element: HTMLElement;
  readonly body: HTMLDivElement;
  setContent(content: Node | string): void;
};
