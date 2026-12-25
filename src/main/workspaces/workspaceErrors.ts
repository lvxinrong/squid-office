import type {
  WorkspaceErrorCode,
  WorkspaceOperationReceipt
} from "../../shared/workspace";

export class WorkspaceError extends Error {
  constructor(
    readonly code: WorkspaceErrorCode,
    message: string
  ) {
    super(message);
    this.name = "WorkspaceError";
  }
}

export function workspaceFailure(
  code: WorkspaceErrorCode,
  message: string
): WorkspaceOperationReceipt {
  return { ok: false, code, message, confirmation: null, workspace: null };
}

export function workspaceCancelled(
  message = "已取消，未写入项目内容。"
): WorkspaceOperationReceipt {
  return { ok: true, code: "cancelled", message, confirmation: null, workspace: null };
}
