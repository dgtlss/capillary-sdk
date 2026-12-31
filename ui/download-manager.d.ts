/// <reference path="ui.d.ts" />
declare namespace CapillaryDownloadManager {
  interface Item {
    id: string; name: string; state: "queued" | "running" | "done" | "failed" | "cancelled";
    /** Whole bytes. Omit total for indeterminate progress. */
    received?: number; total?: number; detail?: string;
  }
  interface Control extends CapillaryUI.Disposable {
    readonly items: readonly Item[];
    upsert(item: Item): void;
    update(id: string, patch: Partial<Omit<Item, "id">>): boolean;
    remove(id: string): boolean;
  }
}
/** The app performs transfers and supplies progress. Cancel and Retry only request action from the app. */
declare function CapillaryDownloadManager(host: HTMLElement, options: {
  label?: string; items?: readonly CapillaryDownloadManager.Item[];
  onCancel?(id: string, manager: CapillaryDownloadManager.Control): void;
  onRetry?(id: string, manager: CapillaryDownloadManager.Control): void;
  /** Called when the app changes byte counts on an existing entry. */
  onProgress?(id: string, received: number, total: number | undefined): void;
}): CapillaryDownloadManager.Control;
