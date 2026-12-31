const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

const rows = 1_000_000;
const categories = new Uint32Array(rows);
const days = new Uint32Array(rows);
const cents = new Uint32Array(rows);
let seed = 42;
function next() {
  seed = seed * 48271 % 2147483647;
  return seed;
}
for (let i = 0; i < rows; i++) {
  categories[i] = next() % 16;
  days[i] = next() % 365;
  cents[i] = next() % 1_000_000 + 1;
}

ipcMain.handle("read", () => categories.length);
ipcMain.handle("sum", (_, { category, first, end }) => {
  let total = 0;
  for (let i = 0; i < categories.length; i++) {
    if (categories[i] === category && days[i] >= first && days[i] < end) {
      total += cents[i];
    }
  }
  return total;
});
ipcMain.handle("masked", (_, { category, first, end }) => {
  let total = 0;
  for (let i = 0; i < categories.length; i++) {
    total += cents[i] * ((categories[i] === category) & (days[i] >= first) & (days[i] < end));
  }
  return total;
});
ipcMain.handle("report", (_, result) => process.stdout.write("BENCH " + result + "\n"));

let ledger;
app.whenReady().then(() => {
  ledger = new BrowserWindow({
    width: 480, height: 360, useContentSize: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  ledger.showInactive();
  ledger.loadFile("web/index.html");
});
app.on("window-all-closed", () => app.quit());
