    compute(name, value = null, options = {}) {
      let id, cancelled = false, finished = false, wake;
      const cancel = () => {
        if (finished || cancelled) return;
        cancelled = true;
        wake?.();
      };
      const run = async () => {
        validate(name);
        const { priority = "normal", signal, onProgress } = options;
        const rank = ["low", "normal", "high"].indexOf(priority);
        if (name.length > 50 || name.startsWith("cap.") || rank < 0 ||
            (onProgress !== undefined && typeof onProgress !== "function")) {
          throw new CapillaryError("invalid_argument", "Invalid compute name or options.");
        }
        const check = () => {
          if (cancelled) throw new CapillaryError("cancelled", "Compute job cancelled.");
        };
        if (signal?.aborted) cancel();
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          check();
          id = await invoke("cap.compute." + rank + "." + name, value);
          let progress = -1;
          while (true) {
            check();
            const result = await invoke("cap.compute.poll", id);
            check();
            if (typeof result !== "number") {
              id = undefined;
              if (result?.ok === true) {
                onProgress?.(100);
                return result.value;
              }
              throw new CapillaryError(result?.error?.code || "protocol", result?.error?.message || "Invalid compute reply.");
            }
            if (result > progress && result < 100) onProgress?.(progress = result);
            check();
            await new Promise(resolve => {
              const timer = setTimeout(resolve, 25);
              wake = () => { clearTimeout(timer); resolve(); };
            });
            wake = undefined;
          }
        } finally {
          finished = true;
          signal?.removeEventListener("abort", cancel);
          if (id !== undefined) invoke("cap.compute.cancel", id).catch(() => {});
        }
      };
      return Object.assign(run(), { cancel });
    },
