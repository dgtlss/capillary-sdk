/// <reference path="ui.d.ts" />
declare function CapillaryForm(host: HTMLElement, options: {
  title: string; description?: string; submit?: string; success?: string; danger?: boolean;
  fields: readonly (Omit<CapillaryUI.Field, "validate"> & {
    minLength?: number; min?: number | string; max?: number | string; step?: number | "any"; autocomplete?: string;
    validate?(value: string, values: Readonly<Record<string, string>>): string | void;
  })[];
  onSubmit(values: Record<string, string>): void | Promise<void>;
}): CapillaryUI.Disposable & { submit(): Promise<boolean>; reset(): void };
