/// <reference path="ui.d.ts" />
declare function CapillaryNotifications(host: HTMLElement, options: {
  label: string; limit?: number;
}): CapillaryUI.Disposable & {
  show(notification: {
    message: string; kind?: "info" | "success" | "error";
    /** Milliseconds. Omit or pass zero to keep the notification until dismissed. */
    duration?: number;
    action?: { label: string; run(): void };
  }): number;
  dismiss(id: number): void;
  clear(): void;
};
