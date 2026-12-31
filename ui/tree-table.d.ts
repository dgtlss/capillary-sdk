/** Classic global installed by capillary-ui/tree-table.js. */
declare function CapillaryTreeTable(host: HTMLElement, options: CapillaryTreeTable.Options): CapillaryTreeTable.TreeTable;

declare namespace CapillaryTreeTable {
  interface Row {
    id: string;
    children?: readonly Row[];
    [key: string]: unknown;
  }
  interface Column {
    key: string;
    label: string;
    width?: number;
    align?: "start" | "end";
    format?(value: unknown, row: Row): string;
  }
  interface Options {
    label: string;
    columns: readonly Column[];
    nodes: readonly Row[];
    expanded?: Iterable<string>;
    selected?: string;
    rowHeight?: number;
    empty?: string;
    onSelect?(row: Row): void;
    onActivate?(row: Row): void;
  }
  interface TreeTable {
    readonly selected: Row | undefined;
    set(nodes: readonly Row[], selectedId?: string): void;
    /** Select a visible row by ID. */
    select(id: string): boolean;
    destroy(): void;
  }
}
