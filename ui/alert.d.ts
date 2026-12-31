/// <reference path="ui.d.ts" />
declare namespace CapillaryAlert {
  interface Options {
    title?: string; message?: string;
    /** Danger alerts are assertive. Other tones use a polite status. */
    tone?: "info" | "success" | "warning" | "danger";
    action?: { label: string; run(alert: Control): void };
    dismissible?: boolean; onDismiss?(): void;
  }
  interface Control extends CapillaryUI.Disposable {
    readonly element: HTMLDivElement;
    /** Replace the alert and show it again if dismissed. */
    set(options: Options): void;
    dismiss(): void;
    show(): void;
  }
}
declare function CapillaryAlert(host: HTMLElement, options?: CapillaryAlert.Options): CapillaryAlert.Control;
