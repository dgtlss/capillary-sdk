/// <reference path="ui.d.ts" />
declare namespace CapillarySettingsWindow {
  type Value = string | boolean;
  type Preference = { name: string; label: string; description?: string; disabled?: boolean } & (
    | { type: "text"; value: string }
    | { type: "checkbox"; value: boolean }
    | { type: "select"; value: string; options: readonly string[] }
  );
}
/** Inline preference editor. The app applies and persists preference changes. */
declare function CapillarySettingsWindow(host: HTMLElement, options: {
  label?: string;
  groups: readonly { id: string; label: string; fields: readonly CapillarySettingsWindow.Preference[] }[];
  selected?: string;
  onSelect?(id: string): void;
  onChange?(name: string, value: CapillarySettingsWindow.Value): void;
}): CapillaryUI.Disposable & {
  readonly selected: string;
  readonly values: Readonly<Record<string, CapillarySettingsWindow.Value>>;
  select(id: string): boolean;
  /** Synchronize from the app without emitting onChange. */
  set(name: string, value: CapillarySettingsWindow.Value): boolean;
};
