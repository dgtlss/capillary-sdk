/// <reference path="ui.d.ts" />
declare namespace CapillaryIcon {
  type Options = {
    /** Omit the label for a decorative icon. */
    label?: string;
    /** Width and height in CSS pixels. Defaults to 24. */
    size?: number;
  } & (
    /** A local .svg URL or an SVG data URL from a bundler. Rendered as a monochrome mask. */
    { src: string; path?: never } |
    /** Line path data in a 24 by 24 view box. */
    { path: string; src?: never }
  );
}
declare function CapillaryIcon(host: HTMLElement, options: CapillaryIcon.Options): CapillaryUI.Disposable & {
  readonly element: SVGSVGElement;
  set(options: CapillaryIcon.Options): void;
};
