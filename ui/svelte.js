// Svelte action. A changed factory or options object starts a new control.
export function capillary(host, [create, options, ready]) {
  let control = create(host, options);
  ready?.(control);
  return {
    update([next, props, callback]) {
      if (next !== create || props !== options) {
        control.destroy();
        create = next;
        options = props;
        control = create(host, options);
      } else if (callback === ready) return;
      ready = callback;
      ready?.(control);
    },
    destroy() { control.destroy(); },
  };
}

// Svelte 5.29+ attachment. Svelte reruns it when reactive arguments change.
export function attachCapillary(create, options, ready) {
  return host => {
    const control = create(host, options);
    ready?.(control);
    return () => control.destroy();
  };
}
