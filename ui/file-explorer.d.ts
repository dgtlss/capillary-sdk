/// <reference path="ui.d.ts" />
declare function CapillaryFileExplorer(host: HTMLElement,
  options: Omit<Parameters<typeof CapillaryUI.tree>[1], "label"> & { label?: string }): CapillaryUI.Tree;
