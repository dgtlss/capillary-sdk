interface Desktop {
  app: { name: string };
  notifications: { show(title: string, message: string): Promise<null> };
}

export function notifier(desktop?: Desktop): (message: string, title?: string) => Promise<null>;
