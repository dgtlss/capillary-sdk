import { useLayoutEffect, useRef } from "react";

// Keep options and ready stable across renders to preserve component state.
export function useCapillary(create, options, ready) {
  const host = useRef(null);
  useLayoutEffect(() => {
    const control = create(host.current, options);
    ready?.(control);
    return () => control.destroy();
  }, [create, options, ready]);
  return host;
}
