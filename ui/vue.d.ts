import type { ShallowRef } from "vue";
export function useCapillary<O, C extends { destroy(): void }>(
  create: (host: HTMLElement, options: O) => C, options: O, ready?: (control: C) => void
): ShallowRef<HTMLElement | null>;
