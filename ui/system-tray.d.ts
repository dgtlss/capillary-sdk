/// <reference path="ui.d.ts" />
/** Experimental in-page companion. Configure desktop.tray and forward .Menu IDs in Blood on macOS or Windows. */
declare function CapillarySystemTray(host: HTMLElement, options?: {
  label?: string;
  status?: string;
  items?: readonly { id: string; label: string; disabled?: boolean }[];
  /** App event carrying a forwarded ID, for example "tray". No automatic subscription. */
  event?: string;
  /** App-supplied event source instead of event. Return its unsubscribe function. */
  subscribe?(receive: (id: string) => void): () => void;
  onAction?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly lastId: string | undefined;
  readonly status: string;
  /** Updates the renderer only. */
  setStatus(status: string): void;
};
