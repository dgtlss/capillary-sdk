/// <reference path="ui.d.ts" />
interface CapillaryFileEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: "file" | "folder" | "unknown";
}
type CapillaryFileListing = readonly (string | Pick<CapillaryFileEntry, "name" | "kind">)[];
declare function CapillaryFileBrowser(host: HTMLElement, options?: {
  label?: string;
  /** Slash-separated path relative to app storage. */
  path?: string;
  /** Defaults to capillary.fs.list with services.fs and .FileSystem. Strings have unknown kind. */
  list?(path: string): CapillaryFileListing | Promise<CapillaryFileListing>;
  onNavigate?(path: string): void;
  /** Called for files and unclassified names. Folder activation navigates directly. */
  onActivate?(entry: CapillaryFileEntry): void;
  onError?(error: unknown): void;
}): CapillaryUI.Disposable & {
  readonly path: string;
  readonly busy: boolean;
  readonly selected: CapillaryFileEntry | undefined;
  navigate(path: string): Promise<boolean>;
  refresh(): Promise<boolean>;
};
