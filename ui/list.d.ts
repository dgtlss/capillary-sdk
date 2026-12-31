/** Classic global installed by capillary-ui/list.js. */
declare function CapillaryList(host: HTMLElement, options: CapillaryList.Options): CapillaryList.List;

declare namespace CapillaryList {
  interface Item {
    id: string;
    label: string;
    detail?: string;
    disabled?: boolean;
  }
  interface Options {
    label: string;
    items: readonly Item[];
    ordered?: boolean;
    empty?: string;
    value?: string;
    /** Enables single selection with native radio buttons. */
    onChange?(id: string): void;
  }
  interface List {
    readonly value: string | undefined;
    set(items: readonly Item[]): void;
    /** Returns false for static lists and unavailable items. */
    select(id: string): boolean;
    destroy(): void;
  }
}
