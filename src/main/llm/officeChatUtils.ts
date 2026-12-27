import { isRecord } from "./conversationUtils";
import type { ChatSendInput, ChatTarget } from "./officeChatPort";

export const MAX_CLIENT_MESSAGE_ID_CHARS = 256;

export function cloneSerializable<T>(value: T): T {
  return structuredClone(value);
}

export function isValidClientMessageId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_CLIENT_MESSAGE_ID_CHARS
  );
}

export function isChatTarget(value: unknown): value is ChatTarget {
  if (!isRecord(value) || !isRecord(value.scope)) return false;
  if (typeof value.employeeId !== "string" || value.employeeId.trim().length === 0) {
    return false;
  }
  if (typeof value.conversationId !== "string" || value.conversationId.length === 0) {
    return false;
  }
  const scope = value.scope;
  if (scope.kind === "workspace") {
    return typeof scope.workspaceId === "string" && scope.workspaceId.trim().length > 0;
  }
  return scope.kind === "institute";
}

export function isChatSendInput(value: unknown): value is ChatSendInput {
  return (
    isRecord(value) &&
    typeof value.clientMessageId === "string" &&
    typeof value.content === "string"
  );
}
