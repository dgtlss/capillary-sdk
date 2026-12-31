/// <reference path="ui.d.ts" />
declare function CapillarySplitButton(host: HTMLElement, options: {
  label: string;
  menuLabel?: string;
  disabled?: boolean;
  onClick(primary: HTMLButtonElement): void;
  items: readonly { label: string; disabled?: boolean; run(primary: HTMLButtonElement): void }[];
}): CapillaryUI.Disposable & {
  readonly expanded: boolean;
  open(): void;
  close(): void;
  focus(): void;
  setDisabled(disabled: boolean): void;
  setLabel(label: string): void;
};
