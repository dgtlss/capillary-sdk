/// <reference path="ui.d.ts" />
declare function CapillarySheet(host: HTMLElement, options: {
  title: string;
  label?: string;
  side?: "end" | "start" | "bottom";
  description?: string;
  fields: readonly CapillaryUI.Field[];
  submit?: string;
  cancel?: string;
  onSubmit?(values: Record<string, string>): void | Promise<void>;
}): CapillaryUI.Disposable & {
  readonly trigger: HTMLButtonElement;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  readonly values: Readonly<Record<string, string>>;
  readonly busy: boolean;
};
