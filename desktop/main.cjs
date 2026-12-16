const { app, BrowserWindow, shell } = require("electron");

const APP_URL = "https://wacacio2020-crypto.github.io/caderno-verde/";

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 980,
    minHeight: 650,
    title: "Caderno Verde",
    autoHideMenuBar: true,
    backgroundColor: "#123528",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // Permite a janela OAuth do Firebase/Google aberta pelo próprio app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      const allowed = parsed.hostname === "accounts.google.com" ||
        parsed.hostname.endsWith(".google.com") ||
        parsed.hostname.endsWith(".firebaseapp.com") ||
        parsed.hostname.endsWith(".web.app");
      return allowed ? { action: "allow" } : { action: "deny" };
    } catch {
      return { action: "deny" };
    }
  });

  win.loadURL(APP_URL);
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
