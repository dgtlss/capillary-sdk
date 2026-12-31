// This prelude is visible only inside the async body of a smoke script.
const capillaryTest = (() => {
  function windowsDriver() {
    let counter = 0;
    const pending = new Map();
    const channel = window.chrome.webview;
    channel.addEventListener("message", ({ data }) => {
      const request = pending.get(data?.testId);
      if (!request) return;
      pending.delete(data.testId);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data.value);
    });
    return {
      postMessage(args) {
        return new Promise((resolve, reject) => {
          const testId = ++counter;
          pending.set(testId, { resolve, reject });
          channel.postMessage({ testId, args });
        });
      },
    };
  }
  const host = capillary.app.platform === "windows" ? windowsDriver() : window.webkit.messageHandlers.capillaryTest;
  const call = (method, target, selector = "") => host.postMessage([method, target, selector]);
  return Object.freeze({
    control: (window, id, value = "") => host.postMessage(["control", window, id, value]),
    controlValue: (window, id) => call("controlValue", window, id),
    menu: id => call("menu", id),
    shortcut: (key, shift = false) => call("shortcut", key, shift ? "shift" : ""),
    title: id => call("title", id),
    size: async id => JSON.parse(await call("size", id)),
    read: (id, selector) => call("read", id, selector),
    click: (id, selector) => call("click", id, selector),
    close: id => call("close", id),
    useTestFile: id => call("useTestFile", id),
    cancelDialog: async id => (await call("cancelDialog", id)) === "1",
    answer: async (id, accept) => (await call("answer", id, accept ? "accept" : "cancel")) === "1",
  });
})();
