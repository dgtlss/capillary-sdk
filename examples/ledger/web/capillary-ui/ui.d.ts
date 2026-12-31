/** Global installed by capillary-ui/ui.js. Include this file in your TypeScript project. */
declare namespace CapillaryUI {
  function theme(mode?: "system" | "light" | "dark", platform?: "macos" | "windows" | "linux" | "generic", root?: HTMLElement): void;
  interface Disposable { destroy(): void }
  function split(host: HTMLElement, options: {
    label: string; size?: number; min?: number; max?: number; reserve?: number;
  }): Disposable & { readonly size: number; resize(pixels: number): void };

  interface ViewOptions { label: string; rowHeight?: number; empty?: string }
  interface Column<T> {
    label: string;
    width?: string;
    render(row: T, index: number): string | Node;
    compare?(a: T, b: T): number;
  }
  interface Sort { readonly column: number; readonly direction: "ascending" | "descending" }
  interface Table<T> extends Disposable {
    readonly selected: T | undefined;
    readonly rows: readonly T[];
    readonly order: Sort | undefined;
    sort(column: number, direction?: Sort["direction"]): void;
    readonly index: number;
    set(rows: readonly T[], selectedIndex?: number): void;
    select(index: number): void;
  }
  interface TableOptions<T> extends ViewOptions {
    sort?: Sort;
    rows?: readonly T[];
    columns: readonly Column<T>[];
    onSelect?(row: T, index: number): void;
    onActivate?(row: T, index: number): void;
  }
  function table<T>(host: HTMLElement, options: TableOptions<T>): Table<T>;
  interface GridColumn<T> extends Column<T> {
    editor?(row: T, index: number): EditorOptions;
  }
  interface Grid<T> extends Table<T> {
    edit(column?: number): HTMLDialogElement | undefined;
  }
  interface GridOptions<T> extends TableOptions<T> {
    columns: readonly GridColumn<T>[];
  }
  function grid<T>(host: HTMLElement, options: GridOptions<T>): Grid<T>;

  interface TreeNode { id: string; label: string; children?: readonly TreeNode[] }
  interface Tree extends Disposable {
    readonly selected: TreeNode | undefined;
    set(nodes: readonly TreeNode[], selectedId?: string): void;
    select(id: string): boolean;
  }
  function tree(host: HTMLElement, options: ViewOptions & {
    nodes: readonly TreeNode[];
    expanded?: Iterable<string>;
    selected?: string;
    render?(node: TreeNode): string | Node;
    onSelect?(node: TreeNode): void;
    onActivate?(node: TreeNode): void;
  }): Tree;

  function dialog(options: { title: string; content: Node; onCancel?(): boolean | void }): HTMLDialogElement;
  interface Field {
    name: string;
    label: string;
    type?: "text" | "search" | "date" | "email" | "number" | "password" | "tel" | "url" | "textarea";
    rows?: number;
    options?: readonly string[];
    value?: string;
    required?: boolean;
    maxLength?: number;
    inputMode?: string;
    placeholder?: string;
    validate?(value: string): string | void;
  }
  function form(options: {
    title: string; fields: readonly Field[]; description?: string; submit?: string; danger?: boolean;
    onSubmit(values: Record<string, string>): void | Promise<void>;
  }): HTMLDialogElement;

  interface EditorOptions {
    title: string;
    field: Omit<Field, "name">;
    onSubmit(value: string): void | Promise<void>;
  }
  function editor(options: EditorOptions): HTMLDialogElement;

  function segmented(host: HTMLElement, options: {
    label: string; items: readonly string[]; value?: string; onChange?(value: string): void;
  }): Disposable;
  type ChartType = "line" | "bar";
  interface Point { label: string; value: number }
  function chart(host: HTMLElement, options: {
    label: string; points?: readonly Point[]; type?: ChartType; empty?: string; format?(value: number): string;
  }): Disposable & { set(points: readonly Point[], type?: ChartType): void };
  function reorder<T>(host: HTMLElement, options: {
    label: string; items: readonly T[]; name?(item: T): string; onChange?(items: T[]): void;
  }): Disposable & { readonly items: T[] };

  interface Command { label: string; keywords?: string; hint?: string; run(): void }
  function palette(options: {
    commands: readonly Command[]; label?: string; shortcut?: string | false;
  }): Disposable & { open(): void };
}
