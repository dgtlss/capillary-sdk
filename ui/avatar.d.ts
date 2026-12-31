/// <reference path="ui.d.ts" />
declare namespace CapillaryAvatar {
  interface Options {
    name?: string; initials?: string; src?: string;
    size?: "small" | "medium" | "large";
    status?: "online" | "away" | "busy" | "offline";
  }
}
declare function CapillaryAvatar(host: HTMLElement, options?: CapillaryAvatar.Options): CapillaryUI.Disposable & {
  readonly element: HTMLSpanElement;
  /** Replace the profile, falling back to initials while the image loads or if it fails. */
  set(options: CapillaryAvatar.Options): void;
};
