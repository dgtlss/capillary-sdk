/// <reference path="ui.d.ts" />
declare function CapillaryWindowChrome(host: HTMLElement, options: {
  title: string;
  controls?: {
    minimize?(): unknown; zoom?(): unknown; close?(): unknown; setTitle?(title: string): unknown;
  };
  onError?(error: unknown): void;
}): CapillaryUI.Disposable & { setTitle(title: string): Promise<void> };
