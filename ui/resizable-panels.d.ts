/// <reference path="ui.d.ts" />
declare function CapillaryResizablePanels(host: HTMLElement, options: {
  /** Accessible name of the divider, identifying the first pane. */
  label: string; first?: Node | string; second?: Node | string;
  /** Horizontal places the panes side by side. Vertical stacks them. */
  orientation?: "horizontal" | "vertical";
  /** Container height in pixels. Defaults to 200. */
  height?: number;
  /** First pane's percentage of the available space. Defaults to 40, bounded by 15 and 85. */
  size?: number; min?: number; max?: number;
  onResize?(size: number): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLDivElement;
  readonly first: HTMLDivElement;
  readonly second: HTMLDivElement;
  readonly size: number;
  resize(size: number): void;
  reset(): void;
  focus(): void;
};
