/// <reference path="ui.d.ts" />
declare function CapillaryStepper(host: HTMLElement, options: {
  label: string;
  items: readonly { id: string; label: string; disabled?: boolean }[];
  value?: string;
  onChange?(id: string): void;
}): CapillaryUI.Disposable & {
  readonly value: string | undefined;
  select(id: string): boolean;
  next(): boolean;
  previous(): boolean;
  focus(): void;
};
