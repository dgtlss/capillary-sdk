/// <reference path="ui.d.ts" />
type CapillaryFileSelection =
  | { mode: "browser"; name: string; file: File }
  | { mode: "text"; name: string; text: string }
  | { mode: "import" };
declare function CapillaryFilePicker(host: HTMLElement, options?: {
  label?: string;
  /** Defaults to text with a desktop dialog, browser otherwise. Import sends the path only to Blood. */
  mode?: "browser" | "text" | "import";
  /** Browser file chooser hint only. */
  accept?: string;
  dialog?: {
    openText?(): Promise<{ name: string; text: string } | null>;
    importFile?(): Promise<boolean | null>;
  };
  onChange?(value: CapillaryFileSelection | null): void;
  onError?(error: unknown): void;
}): CapillaryUI.Disposable & {
  readonly value: CapillaryFileSelection | null;
  readonly busy: boolean;
  /** In browser mode this resolves when the chooser opens. Selection arrives via onChange. */
  open(): Promise<void>;
  clear(): void;
};
