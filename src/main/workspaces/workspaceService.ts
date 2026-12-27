import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  Workspace,
  WorkspaceBaseline,
  WorkspaceConfirmation,
  WorkspaceImportScope,
  WorkspaceOperationReceipt,
  WorkspaceRestoreResult
} from "../../shared/workspace";
import {
  WORKSPACE_CONFIRMATION_TTL_MS,
  WORKSPACE_STORAGE_VERSION
} from "../../shared/workspace";
import { readCommittedFile, inspectSourceProject } from "./gitInspection";
import {
  copyInventoryFiles,
  isConfirmationId,
  isWorkspaceId,
  validateWorkspaceDisplayName,
  verifySnapshotCompleteness,
  type WorkspaceFileCopier
} from "./workspaceFiles";
import {
  workspaceCancelled,
  workspaceFailure,
  WorkspaceError
} from "./workspaceErrors";
import {
  WorkspaceStore,
  type NewWorkspaceRecord
} from "./workspaceStore";

interface PendingOperation {
  readonly confirmation: WorkspaceConfirmation;
  readonly displayName: string;
  readonly workspaceId: string;
  readonly sourceRoot: string | null;
}

export interface WorkspaceServiceOptions {
  readonly root: string;
  readonly now?: () => number;
  readonly selectDirectory?: () => Promise<string | null>;
  readonly copier?: WorkspaceFileCopier;
  readonly store?: WorkspaceStore;
}

function emptyReceipt(): WorkspaceOperationReceipt {
  return {
    ok: true,
    code: "success",
    message: "",
    confirmation: null,
    workspace: null
  };
}

export class WorkspaceService {
  private readonly now: () => number;
  private readonly instanceId = randomUUID();
  private readonly selectDirectory: () => Promise<string | null>;
  private readonly copier: WorkspaceFileCopier | undefined;
  private readonly pending = new Map<string, PendingOperation>();
  private readonly running = new Map<string, Promise<WorkspaceOperationReceipt>>();
  private store: WorkspaceStore | null = null;
  private storageError: WorkspaceError | null = null;

  constructor(private readonly options: WorkspaceServiceOptions) {
    this.now = options.now ?? Date.now;
    this.selectDirectory = options.selectDirectory ?? this.defaultDirectoryPicker;
    this.copier = options.copier;
    try {
      this.store = options.store ?? new WorkspaceStore(options.root);
    } catch (error) {
      this.storageError = new WorkspaceError(
        error instanceof WorkspaceError ? error.code : "storage-corrupt",
        "工作区存储无法打开，已停止相关写入。"
      );
    }
  }

  private async defaultDirectoryPicker(): Promise<string | null> {
    const { dialog } = await import("electron");
    const result = await dialog.showOpenDialog({
      title: "选择要导入的项目目录",
      properties: ["openDirectory"]
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  }

  private requireStore(): WorkspaceStore {
    if (this.storageError) throw this.storageError;
    if (!this.store) throw new WorkspaceError("storage-unavailable", "工作区存储不可用。");
    return this.store;
  }

  private confirmationOf(input: {
    readonly confirmationId: string;
    readonly operation: "create-workspace" | "import-workspace";
    readonly workspaceId: string;
    readonly displayName: string;
    readonly scope: WorkspaceImportScope | null;
    readonly summary: string;
    readonly fingerprint: string;
    readonly inventory?: WorkspaceConfirmation["inventory"];
  }): WorkspaceConfirmation {
    return {
      confirmationId: input.confirmationId,
      operation: input.operation,
      workspaceId: input.workspaceId,
      displayName: input.displayName,
      storageLocation: join(this.options.root, input.workspaceId, "project"),
      scope: input.scope,
      summary: input.summary,
      fingerprint: input.fingerprint,
      expiresAt: this.now() + WORKSPACE_CONFIRMATION_TTL_MS,
      permissions: {
        network: false,
        execute: false,
        sourceWrite: false
      },
      inventory: input.inventory ?? null
    };
  }

  prepareCreate(displayName: unknown): WorkspaceOperationReceipt {
    const name = validateWorkspaceDisplayName(displayName);
    if (!name) {
      return workspaceFailure("invalid-input", "项目名称需为 1–80 个字符，且不能包含路径分隔符。");
    }
    const workspaceId = `ws-${randomUUID()}`;
    const confirmationId = `confirm-${randomUUID()}`;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ workspaceId, displayName: name }))
      .digest("hex");
    const confirmation = this.confirmationOf({
      confirmationId,
      operation: "create-workspace",
      workspaceId,
      displayName: name,
      scope: null,
      fingerprint,
      summary: `项目「${name}」；初始为空项目；受控目录 ${join(this.options.root, workspaceId, "project")}；默认不联网、不执行、不写回。确认后只初始化工作区，不派工。`
    });
    this.pending.set(confirmationId, {
      confirmation,
      displayName: name,
      workspaceId,
      sourceRoot: null
    });
    return {
      ...emptyReceipt(),
      message: "请确认创建，也可以修改名称或取消。",
      confirmation
    };
  }

  updateCreateName(confirmationId: unknown, displayName: unknown): WorkspaceOperationReceipt {
    if (!isConfirmationId(confirmationId)) {
      return workspaceFailure("invalid-input", "确认编号格式不正确。");
    }
    const pending = this.pending.get(confirmationId);
    if (!pending || pending.confirmation.operation !== "create-workspace") {
      return workspaceFailure("confirmation-not-found", "这项创建确认已失效，请重新提出。");
    }
    const name = validateWorkspaceDisplayName(displayName);
    if (!name) {
      return workspaceFailure("invalid-input", "新名称不符合要求，请重新输入。");
    }
    const nextConfirmationId = `confirm-${randomUUID()}`;
    const confirmation = this.confirmationOf({
      confirmationId: nextConfirmationId,
      operation: "create-workspace",
      workspaceId: pending.workspaceId,
      displayName: name,
      scope: null,
      fingerprint: createHash("sha256")
        .update(JSON.stringify({ workspaceId: pending.workspaceId, displayName: name }))
        .digest("hex"),
      summary: `项目「${name}」；初始为空项目；受控目录 ${join(this.options.root, pending.workspaceId, "project")}；默认不联网、不执行、不写回。确认后只初始化工作区，不派工。`
    });
    this.pending.delete(confirmationId);
    this.pending.set(nextConfirmationId, {
      confirmation,
      displayName: name,
      workspaceId: pending.workspaceId,
      sourceRoot: null
    });
    return {
      ...emptyReceipt(),
      message: "名称已修改，旧确认已失效，请确认新版本。",
      confirmation
    };
  }

  async prepareImport(scope: WorkspaceImportScope): Promise<WorkspaceOperationReceipt> {
    if (!["committed", "working-tree", "initial-snapshot"].includes(scope)) {
      return workspaceFailure("invalid-input", "不支持的导入范围。");
    }
    for (const [pendingId, pendingOperation] of this.pending) {
      if (pendingOperation.confirmation.operation === "import-workspace") {
        this.pending.delete(pendingId);
      }
    }
    let sourceRoot: string | null;
    try {
      sourceRoot = await this.selectDirectory();
    } catch {
      return workspaceFailure("import-cancelled", "目录选择已取消，未读取项目内容。");
    }
    if (!sourceRoot) {
      return workspaceCancelled("已取消目录选择，未读取或复制项目内容。");
    }

    try {
      const inventory = await inspectSourceProject(sourceRoot, scope);
      const workspaceId = `ws-${randomUUID()}`;
      const confirmationId = `confirm-${randomUUID()}`;
      const displayName =
        validateWorkspaceDisplayName(inventory.sourceName) ?? "导入实验室";
      const scopeLabel =
        inventory.scope === "committed"
          ? "仅已提交版本"
          : inventory.scope === "working-tree"
            ? "包含已提交的本地工作树及允许的本地改动"
            : "建立初始快照";
      const baselineLabel = inventory.baseCommit
        ? `基准 ${inventory.baseCommit.slice(0, 12)}`
        : "无基准提交";
      const summary = `来源「${inventory.sourceName}」；${scopeLabel}；${baselineLabel}；${inventory.fileCount} 个文件，${inventory.totalBytes} 字节；暂存 ${inventory.stagedCount}、未暂存 ${inventory.unstagedCount}、未跟踪 ${inventory.untrackedCount}；排除 ${inventory.skipped.length} 项。确认后复制到受控目录，不写回源目录。`;
      const confirmation = this.confirmationOf({
        confirmationId,
        operation: "import-workspace",
        workspaceId,
        displayName,
        scope: inventory.scope,
        fingerprint: inventory.fingerprint,
        inventory,
        summary
      });
      this.pending.set(confirmationId, {
        confirmation,
        displayName,
        workspaceId,
        sourceRoot
      });
      return {
        ...emptyReceipt(),
        message: "只读盘点完成，请确认导入范围。",
        confirmation
      };
    } catch (error) {
      if (error instanceof WorkspaceError) {
        return workspaceFailure(error.code, error.message);
      }
      return workspaceFailure("import-failed", "项目盘点失败，未复制任何文件。");
    }
  }

  async confirmOperation(confirmationId: unknown): Promise<WorkspaceOperationReceipt> {
    if (!isConfirmationId(confirmationId)) {
      return workspaceFailure("invalid-input", "确认编号格式不正确。");
    }
    const duplicate = this.running.get(confirmationId);
    if (duplicate) return duplicate;
    try {
      const persisted = this.requireStore().getOperationReceipt(confirmationId);
      if (persisted) return persisted;
    } catch (error) {
      return this.failureOf(error, "create-failed");
    }
    const pending = this.pending.get(confirmationId);
    if (!pending) {
      return workspaceFailure("confirmation-not-found", "这项确认不存在、已执行或已过期。");
    }
    if (this.now() >= pending.confirmation.expiresAt) {
      this.pending.delete(confirmationId);
      return workspaceFailure("confirmation-expired", "这项确认已过期，请重新检查后再确认。");
    }

    const operation = this.executePending(pending).finally(() => {
      this.pending.delete(confirmationId);
      this.running.delete(confirmationId);
    });
    this.running.set(confirmationId, operation);
    return operation;
  }

  private async executePending(pending: PendingOperation): Promise<WorkspaceOperationReceipt> {
    try {
      this.requireStore();
      if (pending.confirmation.operation === "create-workspace") {
        return await this.executeCreate(pending);
      }
      return await this.executeImport(pending);
    } catch (error) {
      return this.failureOf(
        error,
        pending.confirmation.operation === "create-workspace" ? "create-failed" : "import-failed"
      );
    }
  }

  private recordOf(
    pending: PendingOperation,
    baseline: WorkspaceBaseline
  ): NewWorkspaceRecord {
    return {
      workspaceId: pending.workspaceId,
      displayName: pending.displayName,
      createdAt: this.now(),
      lastAccessedAt: this.now(),
      sourceType:
        pending.confirmation.operation === "create-workspace"
          ? "created"
          : (pending.confirmation.inventory?.sourceType ?? "directory"),
      baseline,
      laboratory: {
        laboratoryId: `lab-${pending.workspaceId.slice(3)}`,
        workspaceId: pending.workspaceId
      }
    };
  }

  private successOf(workspace: Workspace): WorkspaceOperationReceipt {
    return {
      ok: true,
      code: "success",
      message: `实验室「${workspace.displayName}」已就绪。未派工、未联网、未修改源目录。`,
      confirmation: null,
      workspace
    };
  }

  private async executeCreate(pending: PendingOperation): Promise<WorkspaceOperationReceipt> {
    const staging = join(this.options.root, `.staging-${pending.workspaceId}`);
    const destination = join(this.options.root, pending.workspaceId);
    await rm(staging, { recursive: true, force: true });
    await mkdir(join(staging, "project"), { recursive: true });
    try {
      await rename(staging, destination);
      const record = this.recordOf(pending, {
        kind: "empty",
        reference: null,
        fingerprint: createHash("sha256").update(`empty:${pending.workspaceId}`).digest("hex")
      });
      const preview: Workspace = {
        ...record,
        status: "ready",
        storageVersion: WORKSPACE_STORAGE_VERSION,
        projectDirectory: "project",
        isOpen: true
      };
      const receipt = this.successOf(preview);
      const workspace = this.requireStore().createWorkspace(
        record,
        pending.confirmation.confirmationId,
        receipt
      );
      return { ...receipt, workspace };
    } catch (error) {
      await rm(destination, { recursive: true, force: true }).catch(() => undefined);
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async executeImport(pending: PendingOperation): Promise<WorkspaceOperationReceipt> {
    if (!pending.sourceRoot || !pending.confirmation.inventory) {
      throw new WorkspaceError("confirmation-mismatch", "导入清单缺失，不能执行导入。");
    }
    const expected = pending.confirmation.inventory;
    const current = await inspectSourceProject(pending.sourceRoot, expected.scope);
    if (current.fingerprint !== expected.fingerprint) {
      throw new WorkspaceError("source-changed", "检查后源目录发生变化，请重新盘点。");
    }

    const staging = join(this.options.root, `.staging-${pending.workspaceId}`);
    const destination = join(this.options.root, pending.workspaceId);
    await rm(staging, { recursive: true, force: true });
    await mkdir(join(staging, "project"), { recursive: true });
    await this.writeOperationLease(staging, pending);
    try {
      if (expected.scope === "committed") {
        for (const file of expected.files) {
          const content = readCommittedFile(
            pending.sourceRoot,
            file.path,
            expected.repositoryPrefix
          );
          const sha256 = createHash("sha256").update(content).digest("hex");
          if (sha256 !== file.sha256) {
            throw new WorkspaceError("source-changed", `提交内容已变化：${file.path}`);
          }
          const destinationFile = join(staging, "project", ...file.path.split("/"));
          await mkdir(dirname(destinationFile), { recursive: true });
          await writeFile(destinationFile, content, { flag: "wx" });
          await this.writeOperationLease(staging, pending);
        }
      } else {
        await copyInventoryFiles({
          sourceRoot: pending.sourceRoot,
          destinationRoot: join(staging, "project"),
          files: expected.files,
          copier: this.copier,
          onFileCopied: () => this.writeOperationLease(staging, pending)
        });
      }
      await verifySnapshotCompleteness(join(staging, "project"), expected.files);
      await rename(staging, destination);
      const record = this.recordOf(pending, {
        kind: expected.scope === "committed" ? "commit" : "snapshot",
        reference: expected.scope === "committed" ? expected.baseCommit : null,
        fingerprint: expected.fingerprint
      });
      const preview: Workspace = {
        ...record,
        status: "ready",
        storageVersion: WORKSPACE_STORAGE_VERSION,
        projectDirectory: "project",
        isOpen: true
      };
      const receipt = this.successOf(preview);
      const workspace = this.requireStore().createWorkspace(
        record,
        pending.confirmation.confirmationId,
        receipt
      );
      return { ...receipt, workspace };
    } catch (error) {
      await rm(destination, { recursive: true, force: true }).catch(() => undefined);
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  cancelOperation(confirmationId: unknown): WorkspaceOperationReceipt {
    if (!isConfirmationId(confirmationId)) {
      return workspaceFailure("invalid-input", "确认编号格式不正确。");
    }
    if (this.running.has(confirmationId)) {
      return workspaceFailure("operation-busy", "操作正在执行，请等待最终结果，不能重复取消。");
    }
    try {
      if (this.requireStore().getOperationReceipt(confirmationId)) {
        return workspaceFailure("operation-busy", "操作已经完成，不能取消。");
      }
    } catch (error) {
      return this.failureOf(error, "workspace-unavailable");
    }
    this.pending.delete(confirmationId);
    return workspaceCancelled();
  }

  listWorkspaces(): readonly Workspace[] {
    try {
      return this.requireStore().listWorkspaces();
    } catch {
      return [];
    }
  }

  async openWorkspace(workspaceId: unknown): Promise<WorkspaceOperationReceipt> {
    if (!isWorkspaceId(workspaceId)) {
      return workspaceFailure("invalid-input", "工作区编号格式不正确。");
    }
    try {
      const store = this.requireStore();
      const workspace = store.getWorkspace(workspaceId);
      if (!workspace) {
        return workspaceFailure("workspace-not-found", "找不到这间实验室。");
      }
      await this.assertProjectDirectory(workspace);
      const opened = store.openWorkspace(workspaceId, this.now());
      if (!opened) {
        return workspaceFailure("workspace-not-found", "找不到这间实验室。");
      }
      return {
        ...emptyReceipt(),
        message: `已切换到实验室「${opened.displayName}」。`,
        workspace: opened
      };
    } catch (error) {
      return this.failureOf(error, "workspace-unavailable");
    }
  }

  private async assertProjectDirectory(workspace: Workspace): Promise<void> {
    const path = join(this.options.root, workspace.workspaceId, workspace.projectDirectory);
    try {
      const stat = await lstat(path);
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new WorkspaceError("workspace-unavailable", "实验室项目目录无效。");
      }
    } catch {
      throw new WorkspaceError("workspace-unavailable", "实验室项目目录缺失或不可访问。");
    }
  }

  private async writeOperationLease(
    staging: string,
    pending: PendingOperation
  ): Promise<void> {
    const metadata = {
      confirmationId: pending.confirmation.confirmationId,
      workspaceId: pending.workspaceId,
      ownerRunId: this.instanceId,
      updatedAt: this.now()
    };
    await writeFile(join(staging, "operation.json"), JSON.stringify(metadata));
  }

  private async cleanupStagingDirectories(): Promise<void> {
    const entries = await readdir(this.options.root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\.staging-ws-[0-9a-f-]{36}$/.test(entry.name)) {
        continue;
      }
      try {
        const metadata = JSON.parse(
          await readFile(join(this.options.root, entry.name, "operation.json"), "utf8")
        ) as {
          confirmationId: string;
          workspaceId: string;
          ownerRunId: string;
          updatedAt: number;
        };
        if (
          !isConfirmationId(metadata.confirmationId) ||
          !isWorkspaceId(metadata.workspaceId) ||
          entry.name !== `.staging-${metadata.workspaceId}` ||
          typeof metadata.ownerRunId !== "string" ||
          metadata.ownerRunId.length === 0 ||
          !Number.isFinite(metadata.updatedAt) ||
          this.running.has(metadata.confirmationId) ||
          this.now() - metadata.updatedAt < WORKSPACE_CONFIRMATION_TTL_MS
        ) {
          continue;
        }
        await rm(join(this.options.root, entry.name), {
          recursive: true,
          force: true
        });
      } catch {
        continue;
      }
    }
  }

  async restoreWorkspaces(): Promise<WorkspaceRestoreResult> {
    try {
      const store = this.requireStore();
      await this.cleanupStagingDirectories();
      const result = store.restore();
      if (!result.activeWorkspace) return result;
      try {
        await this.assertProjectDirectory(result.activeWorkspace);
      } catch {
        return {
          workspaces: result.workspaces,
          activeWorkspace: null,
          error: {
            code: "workspace-unavailable",
            message: "上次实验室内容缺失，未自动打开。请选择其他实验室或重新导入。"
          }
        };
      }
      const activeWorkspace = store.openWorkspace(
        result.activeWorkspace.workspaceId,
        this.now()
      );
      return { ...result, activeWorkspace };
    } catch (error) {
      const code = error instanceof WorkspaceError ? error.code : "storage-corrupt";
      return {
        workspaces: [],
        activeWorkspace: null,
        error: {
          code,
          message: "工作区存储无法读取，未自动恢复。旧数据已保留。"
        }
      };
    }
  }

  private failureOf(error: unknown, fallback: WorkspaceError["code"]): WorkspaceOperationReceipt {
    if (error instanceof WorkspaceError) {
      return workspaceFailure(error.code, error.message);
    }
    return workspaceFailure(fallback, "操作未能完成，未留下可用的工作区。");
  }

  close(): void {
    this.pending.clear();
    this.store?.close();
  }
}
