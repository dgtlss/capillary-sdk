/// <reference path="ui.d.ts" />
declare namespace CapillaryInputGroup {
  interface Control extends CapillaryUI.Disposable {
    readonly element: HTMLInputElement;
    readonly value: string;
    /** Update the editable part without firing onChange. */
    set(value: string): void;
    setDisabled(disabled: boolean): void;
    focus(): void;
  }
  interface Action {
    label: string;
    disabled?: boolean;
    run(value: string, control: Control): void;
  }
}
declare function CapillaryInputGroup(host: HTMLElement, options: {
  label: string; id?: string; name?: string; value?: string; placeholder?: string;
  type?: "text" | "search" | "email" | "password" | "tel" | "url" | "number";
  required?: boolean; disabled?: boolean; readOnly?: boolean; autocomplete?: string; inputMode?: string;
  min?: number | string; max?: number | string; step?: number | "any";
  minLength?: number; maxLength?: number; pattern?: string;
  /** Static text or inline nodes. Affixes are excluded from the submitted value. */
  prefix?: string | Node; suffix?: string | Node;
  actions?: readonly CapillaryInputGroup.Action[];
  onChange?(value: string): void;
}): CapillaryInputGroup.Control;
