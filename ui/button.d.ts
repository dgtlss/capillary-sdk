/// <reference path="ui.d.ts" />
declare function CapillaryButton(host: HTMLElement, options: {
  label: string; variant?: "default" | "primary" | "danger" | "quiet";
  type?: "button" | "submit" | "reset"; disabled?: boolean; name?: string; value?: string;
  busy?: boolean; busyLabel?: string; onClick?(event: MouseEvent): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLButtonElement;
  setLabel(text: string): void;
  setBusy(busy: boolean): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
