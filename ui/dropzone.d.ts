/// <reference path="ui.d.ts" />
declare function CapillaryDropzone(host: HTMLElement, options?: {
  label?: string;
  multiple?: boolean;
  /** Comma-separated extensions and MIME types. A rejected batch preserves the previous selection. */
  accept?: string;
  maxBytes?: number;
  onChange?(files: File[]): void;
  onReject?(reason: string): void;
}): CapillaryUI.Disposable & { readonly files: File[]; clear(): void };
