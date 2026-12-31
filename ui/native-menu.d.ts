/// <reference path="ui.d.ts" />
/** Experimental in-page command menu. Native menu items are configured in Blood. */
declare function CapillaryNativeMenu(host: HTMLElement, options?: {
  label?: string;
  items?: readonly { id: string; label: string; disabled?: boolean }[];
  /** Opt into an app event carrying a menu ID via capillary.on. */
  event?: string;
  /** App-supplied event source instead of event. Return its unsubscribe function. */
  subscribe?(receive: (id: string) => void): () => void;
  onAction?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly expanded: boolean;
  readonly lastId: string | undefined;
  open(): void;
  close(): void;
};
