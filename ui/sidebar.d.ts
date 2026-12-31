/// <reference path="ui.d.ts" />
declare function CapillarySidebar(host: HTMLElement, options?: Partial<Parameters<typeof CapillaryUI.split>[1]> & {
  collapsed?: boolean; onToggle?(collapsed: boolean): void;
}): ReturnType<typeof CapillaryUI.split> & {
  readonly collapsed: boolean; collapse(): void; expand(): void; toggle(): void;
};
