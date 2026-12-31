import { onMount, onCleanup } from "solid-js";

export function useCapillary(host, create, options, ready) {
  onMount(() => {
    const control = create(host(), options);
    onCleanup(() => control.destroy());
    ready?.(control);
  });
}
