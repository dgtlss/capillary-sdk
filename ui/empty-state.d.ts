/// <reference path="ui.d.ts" />
declare namespace CapillaryEmptyState {
  interface Options {
    title?: string; description?: string; icon?: "inbox" | "search" | "folder";
    action?: { label: string; run(state: Control): void };
  }
  interface Control extends CapillaryUI.Disposable {
    readonly element: HTMLDivElement;
    set(options: Options): void;
  }
}
declare function CapillaryEmptyState(host: HTMLElement, options?: CapillaryEmptyState.Options): CapillaryEmptyState.Control;
