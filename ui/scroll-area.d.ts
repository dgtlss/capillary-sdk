/// <reference path="ui.d.ts" />
declare function CapillaryScrollArea(host: HTMLElement, options: {
  label: string; content?: Node | string; height?: number;
  onScroll?(position: { top: number; left: number }): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  readonly position: { top: number; left: number };
  scrollTo(options: ScrollToOptions): void;
  setContent(content: Node | string): void;
  focus(): void;
};
