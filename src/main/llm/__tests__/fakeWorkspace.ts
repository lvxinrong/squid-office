import type {
  ConversationAccess,
  ConversationAccessAction,
  ConversationAccessValidator
} from "../../../shared/llmConversation";

export const ALL_CONVERSATION_ACTIONS: readonly ConversationAccessAction[] = [
  "create",
  "read",
  "list",
  "send",
  "subscribe",
  "cancel",
  "close",
  "reset",
  "usage",
  "release-workspace",
  "stats"
];

export function workspaceAccess(
  workspaceId: string,
  employeeId: string
): ConversationAccess {
  return { scope: { kind: "workspace", workspaceId }, employeeId };
}

export function instituteAccess(employeeId: string): ConversationAccess {
  return { scope: { kind: "institute" }, employeeId };
}

/**
 * FakeWorkspace or equivalent test double for the trusted-host access layer.
 * A grant is for a (scope, employeeId) pair plus explicit actions.
 */
export class FakeWorkspaceAccess implements ConversationAccessValidator {
  readonly #grants = new Map<string, Set<ConversationAccessAction>>();

  grant(
    access: ConversationAccess,
    actions: readonly ConversationAccessAction[] = ALL_CONVERSATION_ACTIONS
  ): this {
    const key = this.#key(access);
    const existing = this.#grants.get(key) ?? new Set<ConversationAccessAction>();
    for (const action of actions) existing.add(action);
    this.#grants.set(key, existing);
    return this;
  }

  grantWorkspace(
    workspaceId: string,
    employeeId: string,
    actions: readonly ConversationAccessAction[] = ALL_CONVERSATION_ACTIONS
  ): this {
    return this.grant(workspaceAccess(workspaceId, employeeId), actions);
  }

  grantInstitute(
    employeeId: string,
    actions: readonly ConversationAccessAction[] = ALL_CONVERSATION_ACTIONS
  ): this {
    return this.grant(instituteAccess(employeeId), actions);
  }

  revoke(
    access: ConversationAccess,
    action?: ConversationAccessAction
  ): this {
    const key = this.#key(access);
    if (action === undefined) {
      this.#grants.delete(key);
    } else {
      this.#grants.get(key)?.delete(action);
    }
    return this;
  }

  isAuthorized(access: ConversationAccess, action: ConversationAccessAction): boolean {
    return this.#grants.get(this.#key(access))?.has(action) === true;
  }

  #key(access: ConversationAccess): string {
    return JSON.stringify([
      access.scope.kind,
      access.scope.kind === "workspace" ? access.scope.workspaceId : null,
      access.employeeId
    ]);
  }
}
