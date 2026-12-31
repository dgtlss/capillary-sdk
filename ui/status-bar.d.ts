/// <reference path="ui.d.ts" />
declare namespace CapillaryStatusBar {
  type Tone = "neutral" | "success" | "warning" | "danger";
  interface Item { label: string; run?(bar: Control): void }
  interface Control extends CapillaryUI.Disposable {
    readonly element: HTMLDivElement;
    readonly message: string;
    /** Only the primary message is a live region. */
    setMessage(message: string, tone?: Tone): void;
    setItems(items: readonly Item[]): void;
  }
}
declare function CapillaryStatusBar(host: HTMLElement, options?: {
  label?: string; message?: string; tone?: CapillaryStatusBar.Tone;
  items?: readonly CapillaryStatusBar.Item[];
}): CapillaryStatusBar.Control;
