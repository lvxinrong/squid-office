import { existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Workspace,
  WorkspaceBaseline,
  WorkspaceOperationReceipt,
  WorkspaceRestoreResult,
  WorkspaceSourceType
} from "../../shared/workspace";
import { WORKSPACE_STORAGE_VERSION } from "../../shared/workspace";
import { WorkspaceError } from "./workspaceErrors";
import { isWorkspaceId } from "./workspaceFiles";

export interface NewWorkspaceRecord {
  readonly workspaceId: string;
  readonly displayName: string;
  readonly createdAt: number;
  readonly lastAccessedAt: number;
  readonly sourceType: WorkspaceSourceType;
  readonly baseline: WorkspaceBaseline;
  readonly laboratory: {
    readonly laboratoryId: string;
    readonly workspaceId: string;
  };
}

interface WorkspaceRow {
  readonly workspaceId: string;
  readonly displayName: string;
  readonly createdAt: number;
  readonly lastAccessedAt: number;
  readonly sourceType: WorkspaceSourceType;
  readonly baselineKind: WorkspaceBaseline["kind"];
  readonly baselineReference: string | null;
  readonly baselineFingerprint: string;
  readonly laboratoryId: string;
  readonly storageVersion: number;
  readonly projectDirectory: "project";
}

export class WorkspaceStore {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const registryPath = join(root, "registry.sqlite");
    if (!existsSync(registryPath) && this.hasWorkspaceDirectories()) {
      throw new WorkspaceError(
        "storage-corrupt",
        "登记库缺失，已保留现有项目目录。请恢复登记库后重试。"
      );
    }
    this.db = new DatabaseSync(registryPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
    `);
    this.migrate();
  }

  private migrate(): void {
    const row = this.db.prepare("PRAGMA user_version").get() as {
      user_version: number;
    };
    const version = row.user_version;
    if (version > WORKSPACE_STORAGE_VERSION) {
      throw new WorkspaceError(
        "storage-version-unsupported",
        "工作区存储来自更高版本，当前应用无法打开。"
      );
    }
    if (version === WORKSPACE_STORAGE_VERSION) {
      this.db.prepare("SELECT workspaceId FROM workspaces LIMIT 0").get();
      return;
    }
    this.transaction(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS workspaces (
          workspaceId TEXT PRIMARY KEY,
          displayName TEXT NOT NULL,
          createdAt INTEGER NOT NULL,
          lastAccessedAt INTEGER NOT NULL,
          sourceType TEXT NOT NULL,
          baselineKind TEXT NOT NULL,
          baselineReference TEXT,
          baselineFingerprint TEXT NOT NULL,
          laboratoryId TEXT NOT NULL UNIQUE,
          storageVersion INTEGER NOT NULL,
          projectDirectory TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS app_state (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS operation_receipts (
          confirmationId TEXT PRIMARY KEY,
          receiptJson TEXT NOT NULL,
          createdAt INTEGER NOT NULL
        );
      `);
      this.db.exec(`PRAGMA user_version = ${WORKSPACE_STORAGE_VERSION}`);
    });
  }

  private transaction<T>(operation: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private hasWorkspaceDirectories(): boolean {
    return readdirSync(this.root, { withFileTypes: true }).some(
      (entry) =>
        entry.isDirectory() &&
        /^ws-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
          entry.name
        )
    );
  }

  private projectDirectoryAvailable(workspaceId: string): boolean {
    try {
      const stat = lstatSync(join(this.root, workspaceId, "project"));
      return stat.isDirectory() && !stat.isSymbolicLink();
    } catch {
      return false;
    }
  }

  private activeWorkspaceId(): string | null {
    const row = this.db
      .prepare("SELECT value FROM app_state WHERE key = 'activeWorkspaceId'")
      .get() as { value: string } | undefined;
    return row?.value ?? null;
  }

  private toWorkspace(row: WorkspaceRow, forceClosed = false): Workspace {
    if (
      !isWorkspaceId(row.workspaceId) ||
      row.laboratoryId !== `lab-${row.workspaceId.slice(3)}` ||
      row.projectDirectory !== "project" ||
      row.storageVersion !== WORKSPACE_STORAGE_VERSION ||
      !Number.isFinite(row.createdAt) ||
      !Number.isFinite(row.lastAccessedAt) ||
      !["created", "git", "directory"].includes(row.sourceType) ||
      !["empty", "commit", "snapshot"].includes(row.baselineKind)
    ) {
      throw new WorkspaceError("storage-corrupt", "工作区记录结构无效。");
    }
    const available = this.projectDirectoryAvailable(row.workspaceId);
    return {
      workspaceId: row.workspaceId,
      displayName: row.displayName,
      createdAt: row.createdAt,
      lastAccessedAt: row.lastAccessedAt,
      status: available ? "ready" : "unavailable",
      sourceType: row.sourceType,
      baseline: {
        kind: row.baselineKind,
        reference: row.baselineReference,
        fingerprint: row.baselineFingerprint
      },
      laboratory: {
        laboratoryId: row.laboratoryId,
        workspaceId: row.workspaceId
      },
      storageVersion: row.storageVersion,
      projectDirectory: row.projectDirectory,
      isOpen: !forceClosed && available && row.workspaceId === this.activeWorkspaceId()
    };
  }

  listWorkspaces(): readonly Workspace[] {
    const rows = this.db
      .prepare("SELECT * FROM workspaces ORDER BY lastAccessedAt DESC, workspaceId")
      .all() as unknown as WorkspaceRow[];
    const forceClosed = this.hasUnregisteredProjectDirectories(rows);
    return rows.map((row) => this.toWorkspace(row, forceClosed));
  }

  getWorkspace(workspaceId: string): Workspace | null {
    const row = this.db
      .prepare("SELECT * FROM workspaces WHERE workspaceId = ?")
      .get(workspaceId) as WorkspaceRow | undefined;
    return row ? this.toWorkspace(row) : null;
  }

  getActiveWorkspace(): Workspace | null {
    const workspaceId = this.activeWorkspaceId();
    return workspaceId ? this.getWorkspace(workspaceId) : null;
  }

  createWorkspace(
    record: NewWorkspaceRecord,
    confirmationId: string,
    receipt: WorkspaceOperationReceipt
  ): Workspace {
    this.transaction(() => {
      this.db
        .prepare(`
          INSERT INTO workspaces (
            workspaceId, displayName, createdAt, lastAccessedAt, sourceType,
            baselineKind, baselineReference, baselineFingerprint,
            laboratoryId, storageVersion, projectDirectory
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          record.workspaceId,
          record.displayName,
          record.createdAt,
          record.lastAccessedAt,
          record.sourceType,
          record.baseline.kind,
          record.baseline.reference,
          record.baseline.fingerprint,
          record.laboratory.laboratoryId,
          WORKSPACE_STORAGE_VERSION,
          "project"
        );
      this.db
        .prepare(`
          INSERT INTO app_state (key, value) VALUES ('activeWorkspaceId', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `)
        .run(record.workspaceId);
      this.db
        .prepare("INSERT INTO operation_receipts (confirmationId, receiptJson, createdAt) VALUES (?, ?, ?)")
        .run(confirmationId, JSON.stringify(receipt), record.createdAt);
    });
    const workspace = this.getWorkspace(record.workspaceId);
    if (!workspace) {
      throw new WorkspaceError("storage-corrupt", "工作区写入后无法读取回执。");
    }
    return workspace;
  }

  openWorkspace(workspaceId: string, lastAccessedAt: number): Workspace | null {
    if (this.hasUnregisteredProjectDirectories(this.listWorkspaces())) {
      throw new WorkspaceError(
        "workspace-unavailable",
        "存在未登记的项目目录，请先恢复其登记记录。"
      );
    }
    const existing = this.getWorkspace(workspaceId);
    if (!existing) return null;
    this.transaction(() => {
      this.db
        .prepare("UPDATE workspaces SET lastAccessedAt = ? WHERE workspaceId = ?")
        .run(lastAccessedAt, workspaceId);
      this.db
        .prepare(`
          INSERT INTO app_state (key, value) VALUES ('activeWorkspaceId', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `)
        .run(workspaceId);
    });
    return this.getWorkspace(workspaceId);
  }

  getOperationReceipt(confirmationId: string): WorkspaceOperationReceipt | null {
    const row = this.db
      .prepare("SELECT receiptJson FROM operation_receipts WHERE confirmationId = ?")
      .get(confirmationId) as { receiptJson: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.receiptJson) as WorkspaceOperationReceipt;
  }

  private hasUnregisteredProjectDirectories(
    workspaces: readonly { readonly workspaceId: string }[]
  ): boolean {
    const registered = new Set(workspaces.map((workspace) => workspace.workspaceId));
    return readdirSync(this.root, { withFileTypes: true }).some(
      (entry) =>
        entry.isDirectory() &&
        /^ws-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
          entry.name
        ) &&
        !registered.has(entry.name)
    );
  }

  restore(): WorkspaceRestoreResult {
    const workspaces = this.listWorkspaces();
    if (this.hasUnregisteredProjectDirectories(workspaces)) {
      return {
        workspaces: workspaces.map((workspace) => ({ ...workspace, isOpen: false })),
        activeWorkspace: null,
        error: {
          code: "workspace-unavailable",
          message: "存在未登记的项目目录，已保留。请恢复其登记记录或重新导入。"
        }
      };
    }
    const activeId = this.activeWorkspaceId();
    const activeWorkspace = activeId ? this.getWorkspace(activeId) : null;
    if (activeWorkspace && activeWorkspace.status !== "ready") {
      return {
        workspaces,
        activeWorkspace: null,
        error: {
          code: "workspace-unavailable",
          message: "上次实验室内容缺失，未自动打开。"
        }
      };
    }
    if (activeId && !activeWorkspace) {
      return {
        workspaces,
        activeWorkspace: null,
        error: {
          code: "workspace-unavailable",
          message: "上次打开的工作区记录不存在，未自动恢复。"
        }
      };
    }
    return {
      workspaces,
      activeWorkspace,
      error: null
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
