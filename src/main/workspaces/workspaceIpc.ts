import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  WorkspaceImportScope,
  WorkspaceOperationReceipt
} from "../../shared/workspace";
import { WORKSPACE_IPC_CHANNELS } from "../../shared/workspace";
import { workspaceFailure, WorkspaceError } from "./workspaceErrors";
import type { WorkspaceService } from "./workspaceService";

const IMPORT_SCOPES = new Set<WorkspaceImportScope>([
  "committed",
  "working-tree",
  "initial-snapshot"
]);

export function isTrustedWorkspaceSender(
  url: string,
  options: Omit<WorkspaceIpcRegistrationOptions, "getWindow"> = {}
): boolean {
  const productionUrl =
    options.productionUrl ?? pathToFileURL(join(__dirname, "../renderer/index.html")).href;
  if (url === productionUrl) return true;
  const development = options.development ?? Boolean(process.env.ELECTRON_RENDERER_URL);
  if (!development) return false;
  const developmentOrigin = options.developmentOrigin ?? process.env.ELECTRON_RENDERER_URL;
  return Boolean(developmentOrigin && url === developmentOrigin);
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new WorkspaceError("invalid-input", "工作区请求参数必须是固定结构。");
  }
  return value as Record<string, unknown>;
}

function importScope(value: unknown): WorkspaceImportScope {
  if (typeof value !== "string" || !IMPORT_SCOPES.has(value as WorkspaceImportScope)) {
    throw new WorkspaceError("invalid-input", "导入范围不受支持。");
  }
  return value as WorkspaceImportScope;
}

export interface WorkspaceIpcWindow {
  readonly webContents: {
    readonly id: number;
    readonly mainFrame: {
      readonly url: string;
    };
  };
  isDestroyed?(): boolean;
}

export interface WorkspaceIpcRegistrationOptions {
  readonly getWindow: () => WorkspaceIpcWindow | null;
  readonly productionUrl?: string;
  readonly development?: boolean;
  readonly developmentOrigin?: string;
}

function trusted(
  event: IpcMainInvokeEvent,
  options: WorkspaceIpcRegistrationOptions | undefined
): void {
  const url = event.senderFrame?.url ?? "";
  if (!event.sender) {
    throw new WorkspaceError("invalid-input", "工作区消息缺少发送者信息。");
  }
  const owner = options?.getWindow();
  if (
    !owner ||
    owner.isDestroyed?.() === true ||
    event.sender.id !== owner.webContents.id ||
    event.senderFrame !== owner.webContents.mainFrame
  ) {
    throw new WorkspaceError("invalid-input", "工作区消息不是来自当前应用主窗口的主框架。");
  }
  if (!isTrustedWorkspaceSender(url, options)) {
    throw new WorkspaceError("invalid-input", "工作区消息来源不受信任。");
  }
}

function errorOf(error: unknown): WorkspaceOperationReceipt {
  if (error instanceof WorkspaceError) {
    return workspaceFailure(error.code, error.message);
  }
  return workspaceFailure("invalid-input", "工作区请求无法处理。");
}

export function registerWorkspaceIpc(
  ipc: IpcMain,
  service: WorkspaceService,
  options?: WorkspaceIpcRegistrationOptions
): () => void {
  const handlers: Array<[string, (event: IpcMainInvokeEvent, payload: unknown) => unknown]> = [
    [
      WORKSPACE_IPC_CHANNELS.prepareCreate,
      (event, payload) => {
        trusted(event, options);
        return service.prepareCreate(record(payload).displayName);
      }
    ],
    [
      WORKSPACE_IPC_CHANNELS.updateCreateName,
      (event, payload) => {
        trusted(event, options);
        const input = record(payload);
        return service.updateCreateName(input.confirmationId, input.displayName);
      }
    ],
    [
      WORKSPACE_IPC_CHANNELS.prepareImport,
      async (event, payload) => {
        trusted(event, options);
        try {
          return await service.prepareImport(importScope(record(payload).scope));
        } catch (error) {
          return errorOf(error);
        }
      }
    ],
    [
      WORKSPACE_IPC_CHANNELS.confirmOperation,
      async (event, payload) => {
        trusted(event, options);
        try {
          return await service.confirmOperation(record(payload).confirmationId);
        } catch (error) {
          return errorOf(error);
        }
      }
    ],
    [
      WORKSPACE_IPC_CHANNELS.cancelOperation,
      (event, payload) => {
        trusted(event, options);
        return service.cancelOperation(record(payload).confirmationId);
      }
    ],
    [
      WORKSPACE_IPC_CHANNELS.list,
      (event) => {
        trusted(event, options);
        return service.listWorkspaces();
      }
    ],
    [
      WORKSPACE_IPC_CHANNELS.open,
      async (event, payload) => {
        trusted(event, options);
        try {
          return await service.openWorkspace(record(payload).workspaceId);
        } catch (error) {
          return errorOf(error);
        }
      }
    ],
    [
      WORKSPACE_IPC_CHANNELS.restore,
      async (event) => {
        trusted(event, options);
        try {
          return await service.restoreWorkspaces();
        } catch (error) {
          return errorOf(error);
        }
      }
    ]
  ];

  for (const [channel, handler] of handlers) {
    ipc.handle(channel, async (event, payload) => {
      try {
        return await handler(event, payload);
      } catch (error) {
        return errorOf(error);
      }
    });
  }
  return () => {
    for (const [channel] of handlers) {
      ipc.removeHandler(channel);
    }
  };
}
