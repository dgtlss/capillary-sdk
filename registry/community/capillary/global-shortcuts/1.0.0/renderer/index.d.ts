interface Desktop {
  on(event: "shortcut", handler: (id: string) => void): () => void;
}

export function onShortcut(id: string, handler: () => void, desktop?: Desktop): () => void;

export function shortcutLabel(shortcut: {
  key: string;
  shift?: boolean;
  menu?: string;
  background?: boolean;
}, platform?: "macos" | "windows"): string;
