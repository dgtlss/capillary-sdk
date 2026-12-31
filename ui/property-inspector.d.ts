/// <reference path="ui.d.ts" />
declare function CapillaryPropertyInspector(host: HTMLElement, options: {
  label: string;
  groups: readonly { label: string; fields: readonly CapillaryPropertyInspector.Field[] }[];
  onChange?(name: string, value: CapillaryPropertyInspector.Value): void;
}): CapillaryUI.Disposable & {
  readonly values: Readonly<Record<string, CapillaryPropertyInspector.Value>>;
  reset(): void;
};

declare namespace CapillaryPropertyInspector {
  type Value = string | number | boolean;
  type Field = { name: string; label: string } & (
    | { type: "text"; value: string }
    | { type: "number"; value: number; min?: number; max?: number; step?: number }
    | { type: "checkbox"; value: boolean }
    | { type: "select"; value: string; options: readonly string[] }
  );
}
