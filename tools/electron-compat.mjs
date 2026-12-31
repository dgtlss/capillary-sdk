// Import explicitly from an ES module in the migrated window. No Node runtime or new grants.
const bridge = globalThis.capillary;
const listeners = [];
const event = Object.freeze({});

function checkChannel(channel) {
  if (typeof channel !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(channel) || channel.startsWith("cap.")) {
    throw new TypeError("Use a non-reserved Capillary app channel.");
  }
}

function remove(entry) {
  const index = listeners.indexOf(entry);
  if (index < 0) return;
  listeners.splice(index, 1);
  entry.unsubscribe();
}

function subscribe(channel, listener, once) {
  checkChannel(channel);
  if (typeof listener !== "function") throw new TypeError("Expected a listener function.");
  const entry = { channel, listener };
  entry.unsubscribe = bridge.on(channel, payload => {
    if (once) remove(entry);
    listener.call(ipcRenderer, event, payload);
  });
  listeners.push(entry);
  return ipcRenderer;
}

function off(channel, listener) {
  for (let i = listeners.length - 1; i >= 0; i--) {
    const entry = listeners[i];
    if (entry.channel === channel && entry.listener === listener) {
      remove(entry);
      break;
    }
  }
  return ipcRenderer;
}

export const ipcRenderer = Object.freeze({
  async invoke(channel, ...args) {
    checkChannel(channel);
    if (args.length > 1) throw new TypeError("Pack arguments into one JSON payload.");
    return bridge.invoke(channel, ...args);
  },
  on: (channel, listener) => subscribe(channel, listener, false),
  once: (channel, listener) => subscribe(channel, listener, true),
  off,
  removeListener: off,
  removeAllListeners(channel) {
    for (const entry of [...listeners]) {
      if (channel === undefined || entry.channel === channel) remove(entry);
    }
    return ipcRenderer;
  },
});

export const app = Object.freeze({
  getName: () => bridge.app.name,
  getVersion: () => bridge.app.version,
});

export const clipboard = Object.freeze({
  async readText(type = "clipboard") {
    if (type !== "clipboard") throw new TypeError("Only the system clipboard is supported.");
    return (await bridge.clipboard.readText()) ?? "";
  },
  async writeText(text, type = "clipboard") {
    if (type !== "clipboard") throw new TypeError("Only the system clipboard is supported.");
    await bridge.clipboard.writeText(text);
  },
});

export const dialog = Object.freeze({
  async showMessageBox(options) {
    const { title = bridge.app.name, message, buttons = ["OK"] } = options;
    if (arguments.length !== 1 || Object.keys(options).some(key => !["title", "message", "buttons"].includes(key))
        || typeof message !== "string" || !Array.isArray(buttons) || buttons.length < 1 || buttons.length > 2
        || typeof buttons[0] !== "string" || !buttons[0] || (buttons.length === 1 && buttons[0] !== "OK")
        || (buttons.length === 2 && buttons[1] !== "Cancel")) {
      throw new TypeError("Use title, message and either ['OK'] or ['Action', 'Cancel'].");
    }
    let response = 0;
    if (buttons.length === 1) await bridge.dialog.message(title, message);
    else if (!await bridge.dialog.confirm(title, message, buttons[0])) response = 1;
    return { response, checkboxChecked: false };
  },
});
