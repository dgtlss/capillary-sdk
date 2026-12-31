/// <reference path="field.d.ts" />
declare function CapillaryInput(host: HTMLElement, options: CapillaryField.TextOptions & {
  type?: "text" | "search" | "email" | "password" | "tel" | "url" | "number" | "date" | "time" | "datetime-local";
  min?: number | string; max?: number | string; step?: number | "any"; pattern?: string; inputMode?: string;
}): CapillaryField.Control<HTMLInputElement>;
