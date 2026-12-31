/// <reference path="ui.d.ts" />
declare function CapillaryPagination(host: HTMLElement, options: {
  label?: string;
  /** Total number of pages, at least one. */
  count: number;
  /** One-based page number. */
  page?: number;
  onChange?(page: number): void;
}): CapillaryUI.Disposable & {
  readonly page: number;
  readonly count: number;
  select(page: number): boolean;
  setCount(count: number): void;
};
