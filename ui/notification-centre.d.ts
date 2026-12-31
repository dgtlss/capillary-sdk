/// <reference path="ui.d.ts" />
declare namespace CapillaryNotificationCentre {
  interface Item {
    id: string; title: string; message?: string; time?: string; read?: boolean; archived?: boolean;
  }
}
/** In-memory inbox and history. The app provides all messages and stores any snapshots it needs. */
declare function CapillaryNotificationCentre(host: HTMLElement, options: {
  label?: string;
  items?: readonly CapillaryNotificationCentre.Item[];
  onChange?(items: readonly CapillaryNotificationCentre.Item[]): void;
}): CapillaryUI.Disposable & {
  readonly items: readonly CapillaryNotificationCentre.Item[];
  readonly history: boolean;
  showHistory(show?: boolean): void;
  push(item: CapillaryNotificationCentre.Item): void;
  markRead(id: string, read?: boolean): boolean;
  archive(id: string): boolean;
  restore(id: string): boolean;
  remove(id: string): boolean;
};
