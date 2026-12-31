/// <reference path="ui.d.ts" />
declare namespace CapillaryDockablePanels {
  type Dock = "start" | "end";
  interface Layout { start: readonly string[]; end: readonly string[] }
}
declare function CapillaryDockablePanels(host: HTMLElement, options: {
  label?: string;
  panels: readonly { id: string; label: string; content: string | Node; dock?: CapillaryDockablePanels.Dock }[];
  layout?: CapillaryDockablePanels.Layout;
  onChange?(layout: CapillaryDockablePanels.Layout): void;
}): CapillaryUI.Disposable & {
  readonly layout: CapillaryDockablePanels.Layout;
  /** Zero-based destination after removal. Omit index to append. */
  move(id: string, dock: CapillaryDockablePanels.Dock, index?: number): boolean;
  /** Pass a saved layout containing every ID once, or omit to reset to the panel definitions. */
  restore(layout?: CapillaryDockablePanels.Layout): void;
};
