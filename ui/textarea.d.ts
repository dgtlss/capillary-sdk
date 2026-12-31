/// <reference path="field.d.ts" />
declare function CapillaryTextarea(host: HTMLElement, options: CapillaryField.TextOptions & {
  rows?: number;
}): CapillaryField.Control<HTMLTextAreaElement>;
