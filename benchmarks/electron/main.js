const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

let count = 0;
let counter;
ipcMain.handle("read", () => count);
ipcMain.handle("increment", () => ++count);
ipcMain.handle("report", (_, result) => process.stdout.write("BENCH " + result + "\n"));

app.whenReady().then(() => {
  const background = process.argv.includes("--background");
  counter = new BrowserWindow({
    width: 480, height: 360, useContentSize: true, show: !background,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  if (background) counter.showInactive();
  counter.loadFile("web/index.html");
});
app.on("window-all-closed", () => app.quit());
