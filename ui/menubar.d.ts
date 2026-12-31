/// <reference path="ui.d.ts" />
declare namespace CapillaryMenubar {
  interface Command {
    label: string;
    hint?: string;
    disabled?: boolean;
    checked?: boolean;
    run?(checked?: boolean): void;
  }
  interface Menu { id: string; label: string; items: readonly Command[] }
}
declare function CapillaryMenubar(host: HTMLElement, options: {
  label: string;
  items: readonly CapillaryMenubar.Menu[];
}): CapillaryUI.Disposable & {
  readonly value: string | undefined;
  open(id: string): boolean;
  close(): void;
  focus(): void;
};
