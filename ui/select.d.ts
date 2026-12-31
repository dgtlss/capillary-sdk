/// <reference path="field.d.ts" />
declare function CapillarySelect(host: HTMLElement, options: CapillaryField.Options & {
  items: readonly (string | {value: string; label: string; disabled?: boolean})[];
}): CapillaryField.Control<HTMLSelectElement>;
