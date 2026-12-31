/// <reference path="ui.d.ts" />
declare function CapillaryToolbar(host: HTMLElement, options: {
  label: string;
  items: readonly {
    id: string; label: string; disabled?: boolean; pressed?: boolean; run?(pressed?: boolean): void;
  }[];
}): CapillaryUI.Disposable & {
  setDisabled(id: string, disabled: boolean): void;
  setPressed(id: string, pressed: boolean): void;
};
