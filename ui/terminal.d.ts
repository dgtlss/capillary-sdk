/// <reference path="ui.d.ts" />
declare function CapillaryTerminal(host: HTMLElement, options: {
  label: string; text?: string; capacity?: number; history?: number; prompt?: string;
  onSubmit?(command: string, write: (text: string) => void): void;
}): CapillaryUI.Disposable & { write(text: string): void; clear(): void; focus(): void };
