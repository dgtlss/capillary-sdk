/// <reference path="ui.d.ts" />
/** Two inclusive ISO calendar dates. Use an empty string for an open endpoint. */
declare function CapillaryDateRangePicker(host: HTMLElement, options: {
  label: string; labels?: readonly [string, string];
  /** A shared form name, or use names to submit the endpoints separately. */
  name?: string; names?: readonly [string, string];
  value?: readonly [string, string]; min?: string; max?: string;
  disabled?: boolean; required?: boolean; hint?: string;
  onChange?(value: [string, string]): void;
}): CapillaryUI.Disposable & {
  readonly value: [string, string];
  set(value: readonly [string, string]): void;
  setDisabled(disabled: boolean): void;
  validate(): boolean;
  focus(index?: 0 | 1): void;
};
