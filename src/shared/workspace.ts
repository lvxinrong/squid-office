export const WORKSPACE_STORAGE_VERSION = 1;
export const WORKSPACE_CONFIRMATION_TTL_MS = 5 * 60 * 1000;

export const WORKSPACE_IPC_CHANNELS = {
  prepareCreate: "workspaces:prepare-create",
  updateCreateName: "workspaces:update-create-name",
  prepareImport: "workspaces:prepare-import",
  confirmOperation: "workspaces:confirm-operation",
  cancelOperation: "workspaces:cancel-operation",
  list: "workspaces:list",
  open: "workspaces:open",
  restore: "workspaces:restore"
} as const;

export type WorkspaceSourceType = "created" | "git" | "directory";
export type WorkspaceBaselineKind = "empty" | "commit" | "snapshot";
export type WorkspaceImportScope =
  | "committed"
  | "working-tree"
  | "initial-snapshot";
export type WorkspaceOperationType = "create-workspace" | "import-workspace";

export interface WorkspaceBaseline {
  readonly kind: WorkspaceBaselineKind;
  readonly reference: string | null;
  readonly fingerprint: string;
}

export interface LaboratoryBinding {
  readonly laboratoryId: string;
  readonly workspaceId: string;
}

export interface Workspace {
  readonly workspaceId: string;
  readonly displayName: string;
  readonly createdAt: number;
  readonly lastAccessedAt: number;
  readonly status: "ready" | "unavailable";
  readonly sourceType: WorkspaceSourceType;
  readonly baseline: WorkspaceBaseline;
  readonly laboratory: LaboratoryBinding;
  readonly storageVersion: number;
  readonly projectDirectory: "project";
  readonly isOpen: boolean;
}

export interface WorkspacePermissions {
  readonly network: false;
  readonly execute: false;
  readonly sourceWrite: false;
}

export type WorkspaceChange = "staged" | "unstaged" | "untracked";

export interface WorkspaceInventoryFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
  readonly changes: readonly WorkspaceChange[];
}

export type WorkspaceSkipReason =
  | "sensitive"
  | "dependency"
  | "cache"
  | "symlink"
  | "git-metadata"
  | "unsupported"
  | "too-large";

export interface WorkspaceSkippedFile {
  readonly path: string;
  readonly reason: WorkspaceSkipReason;
}

export interface WorkspaceInventory {
  readonly scope: WorkspaceImportScope;
  readonly sourceType: "git" | "directory";
  readonly sourceName: string;
  readonly repositoryPrefix: string;
  readonly hasGitRepository: boolean;
  readonly hasCommits: boolean;
  readonly baseCommit: string | null;
  readonly files: readonly WorkspaceInventoryFile[];
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly stagedCount: number;
  readonly unstagedCount: number;
  readonly untrackedCount: number;
  readonly skipped: readonly WorkspaceSkippedFile[];
  readonly fingerprint: string;
}

export interface WorkspaceConfirmation {
  readonly confirmationId: string;
  readonly operation: WorkspaceOperationType;
  readonly workspaceId: string;
  readonly displayName: string;
  readonly storageLocation: string;
  readonly scope: WorkspaceImportScope | null;
  readonly summary: string;
  readonly fingerprint: string;
  readonly expiresAt: number;
  readonly permissions: WorkspacePermissions;
  readonly inventory: WorkspaceInventory | null;
}

export type WorkspaceErrorCode =
  | "invalid-input"
  | "confirmation-not-found"
  | "confirmation-expired"
  | "confirmation-mismatch"
  | "operation-busy"
  | "workspace-not-found"
  | "workspace-unavailable"
  | "storage-unavailable"
  | "storage-corrupt"
  | "storage-version-unsupported"
  | "source-changed"
  | "create-failed"
  | "import-failed"
  | "import-cancelled";

export interface WorkspaceErrorInfo {
  readonly code: WorkspaceErrorCode;
  readonly message: string;
}

export type WorkspaceOperationCode =
  | "success"
  | "cancelled"
  | WorkspaceErrorCode;

export interface WorkspaceOperationReceipt {
  readonly ok: boolean;
  readonly code: WorkspaceOperationCode;
  readonly message: string;
  readonly confirmation: WorkspaceConfirmation | null;
  readonly workspace: Workspace | null;
}

export interface WorkspaceRestoreResult {
  readonly workspaces: readonly Workspace[];
  readonly activeWorkspace: Workspace | null;
  readonly error: WorkspaceErrorInfo | null;
}

export interface WorkspaceBridge {
  prepareCreate(input: {
    readonly displayName: string;
  }): Promise<WorkspaceOperationReceipt>;
  updateCreateName(input: {
    readonly confirmationId: string;
    readonly displayName: string;
  }): Promise<WorkspaceOperationReceipt>;
  prepareImport(input: {
    readonly scope: WorkspaceImportScope;
  }): Promise<WorkspaceOperationReceipt>;
  confirmOperation(input: {
    readonly confirmationId: string;
  }): Promise<WorkspaceOperationReceipt>;
  cancelOperation(input: {
    readonly confirmationId: string;
  }): Promise<WorkspaceOperationReceipt>;
  listWorkspaces(): Promise<readonly Workspace[]>;
  openWorkspace(input: {
    readonly workspaceId: string;
  }): Promise<WorkspaceOperationReceipt>;
  restoreWorkspaces(): Promise<WorkspaceRestoreResult>;
}
