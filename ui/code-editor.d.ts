/** Classic global installed by capillary-ui/code-editor.js. */
declare function CapillaryCodeEditor(
  host: HTMLElement, options?: CapillaryCodeEditor.Options
): CapillaryCodeEditor.Editor;

declare namespace CapillaryCodeEditor {
  interface Options {
    label?: string;
    language?: "javascript" | "typescript" | "json" | "blood" | "python" | "text";
    value?: string;
    minimap?: boolean;
    readOnly?: boolean;
    onChange?(value: string): void;
  }
  interface Editor {
    getValue(): string;
    setValue(text: string): void;
    find(text: string): number;
    focus(): void;
    destroy(): void;
  }
}
