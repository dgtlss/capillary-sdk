const { BrowserWindow, app, ipcMain } = require('electron');
const path = require('node:path');

app.whenReady().then(() => {
  ipcMain.handle('ping', () => 'pong');
  ipcMain.handle('save', (_event, value) => value);
  const win = new BrowserWindow({
    title: 'Ping & Pong', width: 640, height: 420,
    minWidth: 360, minHeight: 260, resizable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs') }
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
});
