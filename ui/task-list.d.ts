/// <reference path="ui.d.ts" />
declare namespace CapillaryTaskList {
  interface Item {
    id: string;
    label: string;
    state: "queued" | "running" | "done" | "failed" | "cancelled";
    /** Fraction from 0 to 1. Running tasks without a value are indeterminate. */
    progress?: number;
    detail?: string;
  }
}
declare function CapillaryTaskList(host: HTMLElement, options: {
  label: string; items?: readonly CapillaryTaskList.Item[];
  onCancel?(id: string): void; onRetry?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly items: readonly CapillaryTaskList.Item[];
  upsert(item: CapillaryTaskList.Item): void;
  remove(id: string): void;
};
