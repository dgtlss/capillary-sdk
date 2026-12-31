/** Classic global installed by capillary-ui/data-grid.js. */
declare function CapillaryDataGrid<T extends object>(
  host: HTMLElement, options: CapillaryDataGrid.Options<T>
): CapillaryDataGrid.Grid<T>;

declare namespace CapillaryDataGrid {
  type Key<T> = Extract<keyof T, string>;
  type Column<T> = {
    [K in Key<T>]-?: {
      key: K;
      label: string;
      width?: number;
      align?: "start" | "center" | "end";
      sortable?: boolean;
      editable?: boolean;
      format?(value: T[K], row: T, sourceIndex: number): string;
      parse?(text: string): T[K];
    }
  }[Key<T>];
  type Options<T> = {
    label: string;
    columns: readonly Column<T>[];
    rowHeight?: number;
    onSelect?(sourceIndex: number, key: Key<T>): void;
    onEdit?(sourceIndex: number, key: Key<T>, value: T[Key<T>] | string): void;
  } & ({ rows: readonly T[] } | { rowCount: number; getRow(sourceIndex: number): T });
  interface Grid<T> {
    readonly rowCount: number;
    sort(key: Key<T>, direction?: "asc" | "desc"): Promise<void>;
    filter(text: string): Promise<void>;
    select(displayIndex: number, key?: Key<T>): void;
    scrollTo(displayIndex: number): void;
    destroy(): void;
  }
}
