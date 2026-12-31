/// <reference path="ui.d.ts" />
declare namespace CapillaryBadge {
  type Tone = "neutral" | "success" | "warning" | "danger" | "info";
}
declare function CapillaryBadge(host: HTMLElement, options: {
  text: string; tone?: CapillaryBadge.Tone;
}): CapillaryUI.Disposable & {
  readonly element: HTMLSpanElement;
  /** Omitting tone keeps the current tone. */
  set(text: string, tone?: CapillaryBadge.Tone): void;
};
