import type {
  ConversationEvent,
  ConversationSendReceipt,
  ConversationSnapshot
} from "../../../shared/llmConversation";
import type { ConversationTarget, ResettableChatPort } from "./chatPort";
import { roleOf } from "./chatPort";

const LONG_MARKDOWN = `## 窗外有竹林

窗外有竹林，窗内有一张长桌。

| 项目 | 状态 | 证据 |
| --- | --- | --- |
| 流式回复 | 完成 | 增量已合并 |
| 断线恢复 | 可继续 | 原请求未重复 |

\`\`\`ts
const requestId = "demo-request"
export function stable(requestId: string) {
  return requestId
}
\`\`\`

**加粗**、*斜体*、\`行内代码\`、[安全链接](https://example.com) 和 <script>alert('xss')</script>。`;

type MutableSnapshot = {
  -readonly [Key in keyof ConversationSnapshot]: ConversationSnapshot[Key];
};

interface PortState extends MutableSnapshot {
  replyText: string;
  replyIndex: number;
  lastEvent: ConversationEvent | null;
  disconnectAfter: number | null;
}

type EventInput =
  | { readonly type: "started"; readonly requestId: string; readonly userMessageId: string; readonly assistantMessageId: string; readonly model: string }
  | { readonly type: "text-delta"; readonly requestId: string; readonly delta: string }
  | { readonly type: "completed"; readonly requestId: string; readonly messageId: string; readonly text: string; readonly finishReason: "stop" | "length" | "content-filter" | "tool-calls" | "insufficient-system-resource" | "aborted" | "unknown"; readonly usage: import("../../../shared/llm").LLMUsage | null; readonly model: string }
  | { readonly type: "cancelled"; readonly requestId: string; readonly partialText: string; readonly reason: "requested" | "closed" | "reset" | "workspace-released" | "manager-disposed" }
  | { readonly type: "error"; readonly requestId: string; readonly error: import("../../../shared/llm").LLMErrorInfo; readonly partialText: string }
  | { readonly type: "context-reset"; readonly clearedMessageCount: number }
  | { readonly type: "closed"; readonly reason: "closed" | "workspace-released" | "manager-disposed" };

interface PendingReceipt {
  readonly content: string;
  readonly receipt: ConversationSendReceipt;
}

export class FakeChatPort implements ResettableChatPort {
  private readonly states = new Map<string, PortState>();
  private readonly listeners = new Map<string, Set<{
    onEvent: (event: ConversationEvent) => void;
    onDisconnect: () => void;
  }>>();
  private readonly timers = new Map<string, Set<ReturnType<typeof setTimeout>>>();
  private readonly receipts = new Map<string, PendingReceipt>();
  private readonly disconnected = new Set<string>();
  private sequence = 0;
  private clock = 1_000;
  private disposed = false;

  constructor(private readonly delayMs = 24) {}

  private nextTime(): number {
    this.clock += 1;
    return this.clock;
  }

  private replyFor(target: ConversationTarget): string {
    if (target.employeeId !== "assistant") {
      return "你主动提问后我才回答。这里只展示一条模拟回复，不会开始新的任务。";
    }
    return target.scope.kind === "workspace" && target.scope.workspaceId === "lab-a"
      ? LONG_MARKDOWN
      : "在下雨";
  }

  private stateFor(target: ConversationTarget): PortState {
    const existing = this.states.get(target.conversationId);
    if (existing) {
      const scopeMatches = existing.scope.kind === "workspace"
        ? target.scope.kind === "workspace" && existing.scope.workspaceId === target.scope.workspaceId
        : target.scope.kind === "institute";
      if (!scopeMatches || existing.employeeId !== target.employeeId) {
        throw new Error("conversation-target-mismatch");
      }
      return existing;
    }
    const now = this.nextTime();
    const messages = target.employeeId === "assistant"
      ? [{
          id: `welcome-${target.conversationId}`,
          requestId: `welcome-${target.conversationId}`,
          role: "assistant" as const,
          content: "你好，我是知墨。可以用自然语言讨论项目；这里的内容全部是离线模拟。",
          createdAt: now
        }]
      : [];
    const state: PortState = {
      scope: target.scope,
      employeeId: target.employeeId,
      role: roleOf(target.employeeId),
      conversationId: target.conversationId,
      title: `${target.scope.kind === "workspace" ? target.scope.workspaceId : "institute"} · ${target.employeeId}`,
      status: "idle",
      contextEpoch: 0,
      createdAt: now,
      updatedAt: now,
      lastSeq: 0,
      messages,
      activeRequest: null,
      replyText: this.replyFor(target),
      replyIndex: 0,
      lastEvent: null,
      disconnectAfter: null
    };
    this.states.set(target.conversationId, state);
    return state;
  }

  async snapshot(target: ConversationTarget): Promise<ConversationSnapshot> {
    const state = this.stateFor(target);
    const { replyText, replyIndex, lastEvent, disconnectAfter, ...snapshot } = state;
    return structuredClone(snapshot);
  }

  private receiptKey(
    target: ConversationTarget,
    contextEpoch: number,
    clientMessageId: string
  ): string {
    return JSON.stringify([
      target.scope,
      target.employeeId,
      target.conversationId,
      contextEpoch,
      clientMessageId
    ]);
  }

  async subscribe(
    target: ConversationTarget,
    onEvent: (event: ConversationEvent) => void,
    onDisconnect: () => void
  ): Promise<() => void> {
    const state = this.stateFor(target);
    this.disconnected.delete(target.conversationId);
    const listeners = this.listeners.get(target.conversationId) ?? new Set<{
      onEvent: (event: ConversationEvent) => void;
      onDisconnect: () => void;
    }>();
    const listener = { onEvent, onDisconnect };
    listeners.add(listener);
    this.listeners.set(target.conversationId, listeners);
    if (state.activeRequest) {
      this.schedule(state, () => {
        const lastEvent = state.lastEvent;
        if (
          lastEvent?.type === "text-delta" &&
          state.activeRequest?.requestId === lastEvent.requestId &&
          state.contextEpoch === lastEvent.contextEpoch
        ) {
          listener.onEvent(structuredClone(lastEvent));
        }
        this.scheduleNext(state);
      }, 0);
    }
    return () => {
      listeners.delete(listener);
    };
  }

  async send(
    target: ConversationTarget,
    input: { readonly clientMessageId: string; readonly content: string }
  ): Promise<ConversationSendReceipt> {
    if (this.disposed) throw new Error("preview-disposed");
    const state = this.stateFor(target);
    const receiptKey = this.receiptKey(target, state.contextEpoch, input.clientMessageId);
    const duplicate = this.receipts.get(receiptKey);
    if (duplicate) {
      if (duplicate.content !== input.content) {
        throw new Error("client-message-id-conflict");
      }
      return duplicate.receipt;
    }
    if (this.disconnected.has(target.conversationId)) {
      const error = new Error("网络连接暂时中断") as Error & { code: "connection-lost" };
      error.code = "connection-lost";
      throw error;
    }
    if (state.activeRequest) throw new Error("conversation-busy");

    this.sequence += 1;
    const requestId = `request-${this.sequence}`;
    const assistantMessageId = `assistant-${requestId}`;
    const startedAt = this.nextTime();
    const receipt: ConversationSendReceipt = {
      scope: target.scope,
      employeeId: target.employeeId,
      role: roleOf(target.employeeId),
      conversationId: target.conversationId,
      requestId,
      userMessageId: `user-${requestId}`,
      assistantMessageId,
      contextEpoch: state.contextEpoch,
      startedSeq: state.lastSeq + 1
    };
    this.receipts.set(receiptKey, { content: input.content, receipt });
    state.messages = [
      ...state.messages,
      {
        id: receipt.userMessageId,
        requestId,
        role: "user",
        content: input.content,
        createdAt: startedAt
      },
      {
        id: assistantMessageId,
        requestId,
        role: "assistant",
        content: "",
        createdAt: startedAt
      }
    ];
    state.activeRequest = {
      state: "streaming",
      requestId,
      userMessageId: receipt.userMessageId,
      assistantMessageId,
      model: "offline-demo",
      partialText: "",
      startedAt,
      contextEpoch: state.contextEpoch
    };
    state.status = "streaming";
    state.replyText = this.replyFor(target);
    state.replyIndex = 0;
    this.emit(state, {
      type: "started",
      requestId,
      userMessageId: receipt.userMessageId,
      assistantMessageId,
      model: "offline-demo"
    });
    this.scheduleNext(state);
    return receipt;
  }

  async cancel(target: ConversationTarget, requestId: string): Promise<void> {
    const state = this.stateFor(target);
    if (!state.activeRequest || state.activeRequest.requestId !== requestId) return;
    this.clearTimers(target.conversationId);
    const partialText = state.activeRequest.partialText;
    this.emit(state, {
      type: "cancelled",
      requestId,
      partialText,
      reason: "requested"
    });
    state.activeRequest = null;
    state.status = "idle";
  }

  async reset(target: ConversationTarget): Promise<void> {
    const state = this.stateFor(target);
    this.clearTimers(target.conversationId);
    state.activeRequest = null;
    state.contextEpoch += 1;
    state.status = "idle";
    const clearedMessageCount = state.messages.length;
    state.messages = target.employeeId === "assistant"
      ? [{
          id: `welcome-${target.conversationId}`,
          requestId: `welcome-${target.conversationId}`,
          role: "assistant" as const,
          content: "你好，我是知墨。可以用自然语言讨论项目；这里的内容全部是离线模拟。",
          createdAt: this.nextTime()
        }]
      : [];
    this.emit(state, {
      type: "context-reset",
      clearedMessageCount
    });
  }

  simulateDisconnect(target: ConversationTarget): void {
    this.stateFor(target);
    this.clearTimers(target.conversationId);
    this.disconnected.add(target.conversationId);
    for (const listener of [...(this.listeners.get(target.conversationId) ?? [])]) {
      listener.onDisconnect();
    }
  }

  private scheduleNext(state: PortState): void {
    if (this.disposed || !state.activeRequest || this.disconnected.has(state.conversationId)) return;
    if (state.disconnectAfter !== null && state.replyIndex >= state.disconnectAfter) {
      this.simulateDisconnect(state);
      return;
    }
    if (state.replyIndex >= state.replyText.length) {
      this.schedule(state, () => {
        if (!state.activeRequest) return;
        const requestId = state.activeRequest.requestId;
        this.emit(state, {
          type: "completed",
          requestId,
          messageId: state.activeRequest.assistantMessageId,
          text: state.replyText,
          finishReason: "stop",
          usage: null,
          model: "offline-demo"
        });
        state.activeRequest = null;
        state.status = "idle";
      }, this.delayMs);
      return;
    }
    const chunk = state.replyText.slice(state.replyIndex, state.replyIndex + 8);
    this.schedule(state, () => {
      if (!state.activeRequest) return;
      this.emit(state, { type: "text-delta", requestId: state.activeRequest.requestId, delta: chunk });
      state.replyIndex += chunk.length;
      this.scheduleNext(state);
    }, this.delayMs);
  }

  private schedule(state: PortState, callback: () => void, delayMs: number): void {
    const handle = setTimeout(() => {
      this.timers.get(state.conversationId)?.delete(handle);
      if (!this.disposed) callback();
    }, delayMs);
    const timers = this.timers.get(state.conversationId) ?? new Set<ReturnType<typeof setTimeout>>();
    timers.add(handle);
    this.timers.set(state.conversationId, timers);
  }

  private clearTimers(conversationId: string): void {
    for (const timer of this.timers.get(conversationId) ?? []) clearTimeout(timer);
    this.timers.delete(conversationId);
  }

  private emit(state: PortState, event: EventInput): void {
    state.lastSeq += 1;
    state.updatedAt = this.nextTime();
    const seq = state.lastSeq;
    const at = state.updatedAt;
    if (event.type === "text-delta") {
      if (state.activeRequest) {
        const partialText = state.activeRequest.partialText + event.delta;
        state.activeRequest = { ...state.activeRequest, partialText };
        state.messages = state.messages.map((message) =>
          message.id === state.activeRequest?.assistantMessageId
            ? { ...message, content: partialText }
            : message
        );
      }
    } else if (event.type === "completed") {
      state.messages = state.messages.map((message) =>
        message.id === event.messageId ? { ...message, content: event.text } : message
      );
    }
    const full = {
      ...event,
      seq,
      at,
      scope: state.scope,
      employeeId: state.employeeId,
      role: state.role,
      conversationId: state.conversationId,
      contextEpoch: state.contextEpoch
    } as ConversationEvent;
    if (full.type === "text-delta") {
      state.lastEvent = full;
    } else if (full.type !== "error") {
      state.lastEvent = null;
    }
    for (const listener of [...(this.listeners.get(state.conversationId) ?? [])]) {
      listener.onEvent(full);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const conversationId of this.timers.keys()) this.clearTimers(conversationId);
    this.listeners.clear();
  }
}

export { LONG_MARKDOWN };
