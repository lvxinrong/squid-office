import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";
import { APP_INFO_IPC_CHANNEL } from "../shared/app";
import type { AppInfo } from "../shared/app";
import { registerWorkspaceIpc, WorkspaceService } from "./workspaces";

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: "乌贼研究院",
    backgroundColor: "#171512",
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow = window;
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== window.webContents.getURL()) {
      event.preventDefault();
    }
  });

  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (developmentUrl) {
    void window.loadURL(developmentUrl);
  } else {
    void window.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

function workspaceRoot(): string {
  if (process.env.SQUID_OFFICE_WORKSPACE_ROOT) {
    return process.env.SQUID_OFFICE_WORKSPACE_ROOT;
  }
  return join(
    app.getPath("userData"),
    process.env.ELECTRON_RENDERER_URL ? "workspaces-dev" : "workspaces"
  );
}

let workspaceService: WorkspaceService | null = null;
let unregisterWorkspaceIpc: () => void = () => {};

ipcMain.handle(APP_INFO_IPC_CHANNEL, (): AppInfo => ({
  name: "乌贼研究院",
  version: app.getVersion()
}));

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  unregisterWorkspaceIpc();
  workspaceService?.close();
});

void app.whenReady().then(() => {
  workspaceService = new WorkspaceService({ root: workspaceRoot() });
  const developmentOrigin = process.env.ELECTRON_RENDERER_URL;
  unregisterWorkspaceIpc = registerWorkspaceIpc(ipcMain, workspaceService, {
    getWindow: () => mainWindow,
    productionUrl: pathToFileURL(join(__dirname, "../renderer/index.html")).href,
    development: Boolean(developmentOrigin),
    developmentOrigin
  });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
