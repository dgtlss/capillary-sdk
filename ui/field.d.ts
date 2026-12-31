/// <reference path="ui.d.ts" />
declare namespace CapillaryField {
  interface Options {
    label: string;
    id?: string;
    name?: string;
    hint?: string;
    value?: string;
    placeholder?: string;
    disabled?: boolean;
    required?: boolean;
    validate?(value: string): string | void;
    onChange?(value: string): void;
  }
  interface TextOptions extends Options {
    readOnly?: boolean;
    maxLength?: number;
    minLength?: number;
    autocomplete?: string;
  }
  interface Control<T extends HTMLElement> extends CapillaryUI.Disposable {
    readonly element: T;
    readonly value: string;
    set(value: string): void;
    setDisabled(disabled: boolean): void;
    validate(): boolean;
    focus(): void;
  }
}
