/// <reference path="ui.d.ts" />
declare namespace CapillaryKbd {
  /** Plus-separated keys or an array. Use Mod for Command or Control and Plus for a literal plus sign. */
  type Shortcut = string | readonly string[];
}
/** Displays a shortcut without registering a key handler. */
declare function CapillaryKbd(host: HTMLElement, options?: {
  shortcut?: CapillaryKbd.Shortcut;
  /** By default follows the nearest Capillary theme root. */
  platform?: "macos" | "windows" | "linux" | "generic";
}): CapillaryUI.Disposable & {
  readonly element: HTMLElement;
  set(shortcut: CapillaryKbd.Shortcut): void;
};
