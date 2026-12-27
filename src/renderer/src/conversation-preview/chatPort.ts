import type {
  ConversationAccess,
  ConversationEvent,
  ConversationScope,
  ConversationSendReceipt,
  ConversationSnapshot
} from "../../../shared/llmConversation";

export type ConversationTarget = ConversationAccess & {
  readonly conversationId: string;
};

export interface ChatPort {
  snapshot(target: ConversationTarget): Promise<ConversationSnapshot>;
  subscribe(
    target: ConversationTarget,
    onEvent: (event: ConversationEvent) => void,
    onDisconnect: () => void
  ): Promise<() => void>;
  send(
    target: ConversationTarget,
    input: { readonly clientMessageId: string; readonly content: string }
  ): Promise<ConversationSendReceipt>;
  cancel(target: ConversationTarget, requestId: string): Promise<void>;
}

export interface ResettableChatPort extends ChatPort {
  reset(target: ConversationTarget): Promise<void>;
  dispose(): void;
}

export interface PreviewWorkspace {
  readonly id: string;
  readonly name: string;
}

export const PREVIEW_WORKSPACES: readonly PreviewWorkspace[] = [
  { id: "lab-a", name: "实验室 A" },
  { id: "lab-b", name: "实验室 B" }
];

export const PREVIEW_EMPLOYEES = [
  { id: "assistant", name: "知墨", proactive: true },
  { id: "researcher", name: "研发员", proactive: false },
  { id: "reviewer", name: "审查员", proactive: false }
] as const;

export function scopeOf(workspaceId: string): ConversationScope {
  return { kind: "workspace", workspaceId };
}

export function conversationIdOf(workspaceId: string, employeeId: string): string {
  return `${workspaceId}:${employeeId}:main`;
}

export function targetOf(
  workspaceId: string,
  employeeId: string,
  conversationId: string
): ConversationTarget {
  return {
    scope: scopeOf(workspaceId),
    employeeId,
    conversationId
  };
}

export function roleOf(employeeId: string): "assistant" | "researcher" | "reviewer" {
  return employeeId === "assistant" ? "assistant" : employeeId === "researcher" ? "researcher" : "reviewer";
}
