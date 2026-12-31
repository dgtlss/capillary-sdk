/// <reference path="ui.d.ts" />
declare namespace CapillaryCommandBar {
  interface Command extends CapillaryUI.Command { disabled?: boolean }
}
declare function CapillaryCommandBar(host: HTMLElement, options: {
  label?: string; placeholder?: string; commands: readonly CapillaryCommandBar.Command[];
}): CapillaryUI.Disposable & {
  readonly query: string;
  readonly selected: CapillaryCommandBar.Command | undefined;
  focus(): void;
  search(query: string): void;
  set(commands: readonly CapillaryCommandBar.Command[]): void;
};
