/// <reference path="ui.d.ts" />
declare namespace CapillaryTheme {
  interface Options {
    platform?: "macos" | "windows" | "linux" | "generic";
    density?: "compact" | "standard" | "comfortable";
    accent?: string;
    radius?: number;
    fontSize?: number;
  }
  function tokens(options?: Options): Record<string, string>;
  function css(options?: Options): string;
  function apply(options?: Options & { mode?: "light" | "dark" | "system" }, root?: HTMLElement): void;
  /** Restore the inline properties present before apply. Mode and platform stay selected. */
  function reset(root?: HTMLElement): void;
}
