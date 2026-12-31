/// <reference path="ui.d.ts" />
declare function CapillaryPanel(host: HTMLElement, options: {
  title: string; actions?: Node | string; content?: Node | string;
  /** Height of the scrollable body in pixels. Defaults to fitting the content. */
  height?: number;
}): CapillaryUI.Disposable & {
  readonly element: HTMLElement;
  readonly body: HTMLDivElement;
  setTitle(title: string): void;
  setContent(content: Node | string): void;
};
