import { contextBridge, ipcRenderer } from "electron";
import { APP_INFO_IPC_CHANNEL } from "../shared/app";
import type { SquidOfficeBridge } from "../shared/bridge";
import { WORKSPACE_IPC_CHANNELS } from "../shared/workspace";

const bridge: SquidOfficeBridge = {
  getAppInfo: () => ipcRenderer.invoke(APP_INFO_IPC_CHANNEL),
  workspaces: {
    prepareCreate: (input) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.prepareCreate, input),
    updateCreateName: (input) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.updateCreateName, input),
    prepareImport: (input) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.prepareImport, input),
    confirmOperation: (input) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.confirmOperation, input),
    cancelOperation: (input) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.cancelOperation, input),
    listWorkspaces: () => ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.list),
    openWorkspace: (input) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.open, input),
    restoreWorkspaces: () =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.restore)
  }
};

contextBridge.exposeInMainWorld("squidOffice", bridge);
