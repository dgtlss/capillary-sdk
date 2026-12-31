interface Desktop {
  on(event: "tray", handler: (id: string) => void): () => void;
}

export function onTray(actions: Record<string, () => void>, desktop?: Desktop): () => void;
