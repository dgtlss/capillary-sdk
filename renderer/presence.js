    presence: Object.freeze({
      available: async () => (await invoke("cap.presence.available")) === true,
      verify: async reason => {
        if (typeof reason !== "string") throw new CapillaryError("invalid_argument", "Expected a verification reason.");
        return (await invoke("cap.presence.verify", reason)) === true;
      },
      onPowerChange(handler) {
        if (metadata.app.desktop?.powerEvents !== true)
          throw new CapillaryError("unavailable", "Enable desktop.powerEvents to receive power transitions.");
        return on("cap.presence.power", handler);
      },
    }),
