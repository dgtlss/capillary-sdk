/// <reference path="ui.d.ts" />
declare function CapillaryChart(host: HTMLElement, options: Parameters<typeof CapillaryUI.chart>[1] & {
  capacity?: number;
}): ReturnType<typeof CapillaryUI.chart> & {
  append(point: CapillaryUI.Point): void; readonly paused: boolean; pause(): void; resume(): void;
};
