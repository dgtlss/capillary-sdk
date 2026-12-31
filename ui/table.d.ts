/** Classic global installed by capillary-ui/table.js. */
declare function CapillaryTable<T extends object>(
  host: HTMLElement, options: CapillaryTable.Options<T>
): CapillaryTable.Table<T>;

declare namespace CapillaryTable {
  type Key<T> = Extract<keyof T, string>;
  type Column<T> = {
    [K in Key<T>]-?: {
      key: K;
      label: string;
      align?: "start" | "end";
      sortable?: boolean;
      format?(value: T[K], row: T): string;
    }
  }[Key<T>];
  interface Options<T> {
    label: string;
    columns: readonly Column<T>[];
    rows: readonly T[];
    empty?: string;
  }
  interface Table<T> {
    /** A snapshot in display order. */
    readonly rows: readonly T[];
    set(rows: readonly T[]): void;
    /** Sort by raw values. Omit direction to toggle a sortable column. */
    sort(key: Key<T>, direction?: "asc" | "desc"): void;
    destroy(): void;
  }
}
