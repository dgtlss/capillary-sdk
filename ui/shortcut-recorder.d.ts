/// <reference path="ui.d.ts" />
/** Captures a key combination on the focused button. Registration belongs to the app. */
declare function CapillaryShortcutRecorder(host: HTMLElement, options: {
  label?: string;
  /** Display string such as Ctrl+Shift+K. Empty means unassigned. */
  value?: string;
  onChange?(value: string): void;
}): CapillaryUI.Disposable & {
  readonly value: string;
  readonly recording: boolean;
  start(): void;
  cancel(): void;
  set(value: string): void;
};
