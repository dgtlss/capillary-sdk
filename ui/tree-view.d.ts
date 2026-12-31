/// <reference path="ui.d.ts" />
/** Classic global installed by capillary-ui/tree-view.js. */
declare function CapillaryTreeView(host: HTMLElement, options: CapillaryTreeView.Options): CapillaryUI.Tree;

declare namespace CapillaryTreeView {
  type Options = Parameters<typeof CapillaryUI.tree>[1];
}
