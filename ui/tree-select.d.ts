/// <reference path="ui.d.ts" />
declare function CapillaryTreeSelect(host: HTMLElement, options?: {
  label?: string; name?: string; placeholder?: string; value?: string;
  nodes?: readonly CapillaryTreeSelect.Node[]; expanded?: Iterable<string>;
  required?: boolean; disabled?: boolean;
  onChange?(value: string): void;
}): CapillaryUI.Disposable & {
  readonly element: HTMLInputElement;
  /** Selected node id, or an empty string for no selection. */
  readonly value: string;
  set(id: string): void;
  setDisabled(disabled: boolean): void;
  focus(): void;
};
declare namespace CapillaryTreeSelect {
  interface Node { id: string; label: string; children?: readonly Node[]; disabled?: boolean }
}
