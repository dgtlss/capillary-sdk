/// <reference path="ui.d.ts" />
declare function CapillaryPathBar(host: HTMLElement, options?: {
  label?: string;
  root?: string;
  /** Slash-separated relative path. An empty string represents the root. */
  path?: string;
  onChange?(path: string): void;
}): CapillaryUI.Disposable & { readonly path: string; set(path: string): void };
