/// <reference path="ui.d.ts" />
declare namespace CapillaryToggleGroup {
  interface Options {
    label: string;
    items: readonly { id: string; label: string; disabled?: boolean }[];
  }
  interface Control<T> extends CapillaryUI.Disposable {
    readonly value: T;
    set(value: T): boolean;
    setDisabled(id: string, disabled: boolean): void;
    focus(): void;
  }
}
declare function CapillaryToggleGroup(host: HTMLElement, options: CapillaryToggleGroup.Options & {
  multiple: true; value?: readonly string[]; onChange?(value: readonly string[]): void;
}): CapillaryToggleGroup.Control<readonly string[]>;
declare function CapillaryToggleGroup(host: HTMLElement, options: CapillaryToggleGroup.Options & {
  multiple?: false; value?: string; onChange?(value: string | undefined): void;
}): CapillaryToggleGroup.Control<string | undefined>;
