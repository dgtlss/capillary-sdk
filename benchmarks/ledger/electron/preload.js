const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ledger", {
  read: () => ipcRenderer.invoke("read"),
  sum: query => ipcRenderer.invoke("sum", query),
  masked: query => ipcRenderer.invoke("masked", query),
  report: result => ipcRenderer.invoke("report", result),
});
