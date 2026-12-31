import type { RefObject } from "react";
export function useCapillary<O, C extends { destroy(): void }>(
  create: (host: HTMLElement, options: O) => C, options: O, ready?: (control: C) => void
): RefObject<HTMLDivElement | null>;
