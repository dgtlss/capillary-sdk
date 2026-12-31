export interface GridColumn<Key extends string = string> {
  key: Key;
  label: string;
  /** Fixed CSS pixels. Omit for a flexible column. */
  width?: number;
  editable?: boolean;
  align?: "start" | "center" | "end" | "left" | "right";
}

export type GridDirection = "asc" | "desc";
type Result<T> = T | PromiseLike<T>;

export interface GridOptions<Row extends object = Record<string, unknown>, Filter = string> {
  columns: readonly GridColumn<keyof Row & string>[];
  rowCount: number;
  rowHeight?: number;
  label?: string;
  load(offset: number, limit: number): Result<readonly Row[]>;
  edit?(rowIndex: number, key: keyof Row & string, value: string): Result<void>;
  sort?(key: keyof Row & string, direction: GridDirection): Result<void>;
  filter?(query: Filter): Result<void | number>;
  select?(rowIndex: number, key: keyof Row & string): void;
  error?(error: unknown): void;
}

export interface Grid<Filter = string> {
  refresh(rowCount?: number): void;
  scrollTo(rowIndex: number): void;
  filter(query: Filter): Promise<void>;
  dispose(): void;
}

export function createGrid<Row extends object = Record<string, unknown>, Filter = string>(
  container: HTMLElement, options: GridOptions<Row, Filter>
): Grid<Filter>;
