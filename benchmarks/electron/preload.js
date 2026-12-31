const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("counter", {
  read: () => ipcRenderer.invoke("read"),
  increment: () => ipcRenderer.invoke("increment"),
  report: result => ipcRenderer.invoke("report", result),
});
