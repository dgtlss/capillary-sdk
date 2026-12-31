type Params<O, C> = readonly [
  (host: HTMLElement, options: O) => C, O, ((control: C) => void)?
];
export function capillary<O, C extends { destroy(): void }>(
  host: HTMLElement, options: Params<O, C>
): { update(options: Params<O, C>): void; destroy(): void };
export function attachCapillary<O, C extends { destroy(): void }>(
  create: (host: HTMLElement, options: O) => C, options: O, ready?: (control: C) => void
): (host: HTMLElement) => () => void;
