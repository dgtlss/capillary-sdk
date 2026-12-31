export function useCapillary<O, C extends { destroy(): void }>(
  host: () => HTMLElement, create: (host: HTMLElement, options: O) => C, options: O, ready?: (control: C) => void
): void;
