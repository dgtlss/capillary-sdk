/** Classic global installed by capillary-ui/virtual-list.js. */
declare function CapillaryVirtualList<T>(
  host: HTMLElement, options: CapillaryVirtualList.Options<T>
): CapillaryVirtualList.List<T>;

declare namespace CapillaryVirtualList {
  type Source<T> = { items: readonly T[] } | { itemCount: number; getItem(index: number): T };
  type Options<T> = Source<T> & {
    label: string;
    rowHeight?: number;
    empty?: string;
    selectedIndex?: number;
    /** Supply text or a fresh non-interactive node for each mounted item. */
    render?(item: T, index: number): string | Node;
    onSelect?(item: T, index: number): void;
    onActivate?(item: T, index: number): void;
  };
  interface List<T> {
    readonly itemCount: number;
    readonly index: number;
    readonly selected: T | undefined;
    set(source: Source<T>, selectedIndex?: number): void;
    select(index: number): boolean;
    scrollTo(index: number): void;
    destroy(): void;
  }
}
