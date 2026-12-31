import { onMounted, onBeforeUnmount, shallowRef } from "vue";

export function useCapillary(create, options, ready) {
  const host = shallowRef(null);
  let control;
  onMounted(() => {
    control = create(host.value, options);
    ready?.(control);
  });
  onBeforeUnmount(() => control?.destroy());
  return host;
}
