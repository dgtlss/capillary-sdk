/// <reference path="ui.d.ts" />
declare function CapillaryButtonGroup(host: HTMLElement, options: {
  label: string;
  items: readonly { id: string; label: string; disabled?: boolean; run?(): void }[];
  onClick?(id: string): void;
}): CapillaryUI.Disposable & {
  focus(id?: string): void;
  setDisabled(id: string, disabled: boolean): void;
  setLabel(id: string, label: string): void;
};
