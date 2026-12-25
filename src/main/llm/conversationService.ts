import { randomUUID } from "node:crypto";
import type {
  LLMCredentialValidation,
  LLMConversationLimits,
  LLMConversationMessage,
  LLMConversationRole,
  LLMConversationSnapshot,
  LLMMessage,
  LLMSendMessageInput,
  LLMSendReceipt,
  LLMStreamEvent
} from "../../shared/llm";
import { DEFAULT_LLM_LIMITS } from "../../shared/llm";
import { EMPLOYEE_IDS } from "../../shared/world";
import type { CredentialStore } from "./credentialStore";
import {
  groupConversationHistoryTurns,
  trimConversationHistoryToTurns
} from "./conversationContext";
import { LLMError, toLLMError } from "./errors";
import type {
  LLMChatRequest,
  LLMProvider,
  LLMProviderEvent
} from "./provider";

export interface ConversationServiceOptions {
  readonly provider: LLMProvider;
  readonly credentialStore: CredentialStore;
  /** system prompt 不进入公开的 messages 快照，但也绝不会包含 API Key。 */
  readonly systemPrompt?: string;
  readonly limits?: Partial<LLMConversationLimits>;
  /** 默认 true；false 时单次请求使用非流式 JSON 响应。 */
  readonly stream?: boolean;
  readonly now?: () => number;
}

interface ActiveRequest {
  readonly requestId: string;
  readonly role: LLMConversationRole;
  readonly userMessageId: string;
  readonly assistantMessageId: string;
  readonly controller: AbortController;
  partialText: string;
}

interface ConversationState {
  readonly role: LLMConversationRole;
  readonly conversationId: string;
  messages: LLMConversationMessage[];
  activeRequest: ActiveRequest | null;
  snapshot: LLMConversationSnapshot;
}

function isConversationRole(value: string): value is LLMConversationRole {
  return (EMPLOYEE_IDS as readonly string[]).includes(value);
}

function normalizeLimits(
  partial: Partial<LLMConversationLimits> | undefined
): LLMConversationLimits {
  const limits: LLMConversationLimits = { ...DEFAULT_LLM_LIMITS, ...partial };
  const positiveInteger = (value: number): boolean =>
    Number.isInteger(value) && value > 0;

  if (
    !positiveInteger(limits.maxMessageChars) ||
    !positiveInteger(limits.maxHistoryMessages) ||
    !positiveInteger(limits.maxContextChars) ||
    !positiveInteger(limits.maxOutputTokens) ||
    !(Number.isFinite(limits.timeoutMs) && limits.timeoutMs > 0)
  ) {
    throw new RangeError("ConversationService limits 必须为正数（或正整数）。");
  }
  if (limits.maxMessageChars > limits.maxContextChars) {
    throw new RangeError("maxMessageChars 不能大于 maxContextChars。");
  }
  return limits;
}

/**
 * 内存中的多角色对话上下文 + 单请求生命周期管理。
 *
 * - 每个员工角色有独立 conversationId 与独立消息数组；
 * - 同一角色同一时刻最多一个活跃 request；
 * - 成功完成的回答才进入上下文；失败/取消只通过事件返回 partialText；
 * - 每次请求有独立 AbortController 与 requestId，旧请求的回调通过 active
 *   身份检查失效，迟到内容不能污染新请求；
 * - 只产出纯文本事件；没有工具调用、命令、文件执行或批准入口。
 *
 * 本服务在主进程内使用，绝不会把 API Key 放入快照或事件。
 */
export class ConversationService {
  readonly #provider: LLMProvider;
  readonly #credentialStore: CredentialStore;
  readonly #systemPrompt: string;
  readonly #limits: LLMConversationLimits;
  readonly #stream: boolean;
  readonly #now: () => number;
  readonly #conversations = new Map<LLMConversationRole, ConversationState>();
  readonly #listeners = new Set<(event: LLMStreamEvent) => void>();
  #disposed = false;

  constructor(options: ConversationServiceOptions) {
    this.#provider = options.provider;
    this.#credentialStore = options.credentialStore;
    this.#systemPrompt = typeof options.systemPrompt === "string" ? options.systemPrompt.trim() : "";
    this.#limits = normalizeLimits(options.limits);
    this.#stream = options.stream ?? true;
    this.#now = options.now ?? (() => Date.now());
  }

  get limits(): LLMConversationLimits {
    return this.#limits;
  }

  getConversation(role: LLMConversationRole): LLMConversationSnapshot {
    this.#assertRole(role);
    return this.#ensureConversation(role).snapshot;
  }

  subscribe(listener: (event: LLMStreamEvent) => void): () => void {
    this.#listeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      this.#listeners.delete(listener);
    };
  }

  /**
   * 接收一条用户消息并开始生成。输入/忙碌错误会同步抛出 LLMError；
   * 凭据、网络和模型错误会以 terminal error 事件出现。
   */
  sendMessage(input: LLMSendMessageInput): LLMSendReceipt {
    if (this.#disposed) {
      throw new LLMError("invalid-request", "LLM 服务已关闭。");
    }
    this.#assertRole(input.role);

    if (typeof input.content !== "string") {
      throw new LLMError("invalid-request", "消息内容必须是文本。");
    }
    const content = input.content.trim();
    if (content.length === 0) {
      throw new LLMError("invalid-request", "消息不能为空。");
    }
    if (content.length > this.#limits.maxMessageChars) {
      throw new LLMError(
        "invalid-request",
        `消息长度不能超过 ${this.#limits.maxMessageChars} 个字符。`
      );
    }

    const conversation = this.#ensureConversation(input.role);
    if (conversation.activeRequest !== null) {
      throw new LLMError("conversation-busy");
    }

    const requestId = this.#newId("request");
    const userMessageId = this.#newId("user-message");
    const assistantMessageId = this.#newId("assistant-message");
    const createdAt = this.#now();

    const userMessage: LLMConversationMessage = {
      id: userMessageId,
      requestId,
      role: "user",
      content,
      createdAt
    };

    // The user message is part of the transcript immediately; the assistant
    // message is appended only after a successful completed event.
    conversation.messages = this.#trimHistory([...conversation.messages, userMessage]);
    const contextMessages = this.#buildContextMessages(conversation.messages);

    const request: ActiveRequest = {
      requestId,
      role: input.role,
      userMessageId,
      assistantMessageId,
      controller: new AbortController(),
      partialText: ""
    };
    conversation.activeRequest = request;
    this.#refreshSnapshot(conversation);

    this.#emit({
      type: "started",
      conversationId: conversation.conversationId,
      requestId,
      role: input.role,
      userMessageId,
      createdAt,
      model: this.#provider.model
    });

    // A subscriber may have cancelled/replaced the request during "started".
    if (conversation.activeRequest === request) {
      void this.#run(conversation, request, contextMessages);
    }

    return { conversationId: conversation.conversationId, requestId, userMessageId };
  }

  /** 取消当前回答。返回 true 表示确实取消了一个仍在进行的请求。 */
  cancel(role: LLMConversationRole, requestId?: string): boolean {
    if (!isConversationRole(role)) return false;
    const conversation = this.#conversations.get(role);
    const request = conversation?.activeRequest ?? null;
    if (conversation === undefined || request === null) return false;
    if (requestId !== undefined && requestId !== request.requestId) return false;

    // Detach before abort/emit so re-entrant sendMessage sees a free slot and
    // any stale provider callback can never touch the new request.
    conversation.activeRequest = null;
    this.#refreshSnapshot(conversation);
    request.controller.abort();
    this.#emit({
      type: "cancelled",
      conversationId: conversation.conversationId,
      requestId: request.requestId,
      role,
      partialText: request.partialText
    });
    return true;
  }

  /** 用保存的密钥调用 provider 的校验接口；不返回密钥。 */
  validateCredential(): Promise<LLMCredentialValidation> {
    return this.#credentialStore.validate((apiKey) =>
      this.#provider.validateApiKey(apiKey, { timeoutMs: this.#limits.timeoutMs })
    );
  }

  /** 取消所有进行中的请求并清空监听者；之后的 sendMessage 会被拒绝。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const role of EMPLOYEE_IDS) {
      this.cancel(role);
    }
    this.#listeners.clear();
  }

  #assertRole(role: LLMConversationRole): void {
    if (!isConversationRole(role)) {
      throw new LLMError("invalid-request", "未知的角色。");
    }
  }

  #newId(prefix: string): string {
    return `${prefix}-${randomUUID()}`;
  }

  #ensureConversation(role: LLMConversationRole): ConversationState {
    let conversation = this.#conversations.get(role);
    if (conversation === undefined) {
      const conversationId = this.#newId("conversation");
      conversation = {
        role,
        conversationId,
        messages: [],
        activeRequest: null,
        snapshot: {
          conversationId,
          role,
          messages: [],
          activeRequestId: null
        }
      };
      this.#conversations.set(role, conversation);
    }
    return conversation;
  }

  #refreshSnapshot(conversation: ConversationState): void {
    conversation.snapshot = {
      conversationId: conversation.conversationId,
      role: conversation.role,
      messages: conversation.messages,
      activeRequestId: conversation.activeRequest?.requestId ?? null
    };
  }

  #trimHistory(messages: readonly LLMConversationMessage[]): LLMConversationMessage[] {
    return trimConversationHistoryToTurns(messages, this.#limits.maxHistoryMessages);
  }

  /**
   * System prompt + the most recent complete turns that fit the character
   * budget. A turn is never split: dropping an older user message also drops
   * its assistant answer, and no orphan assistant becomes the first context
   * message after trimming.
   */
  #buildContextMessages(messages: readonly LLMConversationMessage[]): LLMMessage[] {
    const selected: LLMMessage[] = [];
    let usedChars = 0;
    const turns = groupConversationHistoryTurns(messages);
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      const turn = turns[index];
      if (turn === undefined) continue;
      const turnChars = turn.reduce(
        (total, message) => total + message.content.length,
        0
      );
      if (selected.length > 0 && usedChars + turnChars > this.#limits.maxContextChars) {
        break;
      }
      selected.unshift(
        ...turn.map((message) => ({ role: message.role, content: message.content }))
      );
      usedChars += turnChars;
    }
    if (this.#systemPrompt.length > 0) {
      selected.unshift({ role: "system", content: this.#systemPrompt });
    }
    return selected;
  }

  async #run(
    conversation: ConversationState,
    request: ActiveRequest,
    contextMessages: readonly LLMMessage[]
  ): Promise<void> {
    const isCurrent = (): boolean =>
      this.#conversations.get(request.role)?.activeRequest === request;

    let completed = false;
    try {
      await this.#credentialStore.withApiKey(async (apiKey) => {
        if (!isCurrent()) return;

        const providerRequest: LLMChatRequest = {
          messages: contextMessages,
          stream: this.#stream,
          maxTokens: this.#limits.maxOutputTokens,
          timeoutMs: this.#limits.timeoutMs,
          signal: request.controller.signal
        };

        for await (const event of this.#provider.chat(providerRequest, { apiKey })) {
          if (!isCurrent()) return;
          if (event.type === "text-delta") {
            if (event.delta.length === 0) continue;
            request.partialText += event.delta;
            this.#emit({
              type: "text-delta",
              conversationId: conversation.conversationId,
              requestId: request.requestId,
              role: request.role,
              delta: event.delta
            });
          } else {
            this.#complete(conversation, request, event);
            completed = true;
            return;
          }
        }
      });

      if (completed) return;
      if (!isCurrent()) return;
      throw new LLMError("stream-interrupted");
    } catch (error) {
      if (!isCurrent()) return;
      this.#fail(conversation, request, error);
    }
  }

  #complete(
    conversation: ConversationState,
    request: ActiveRequest,
    event: Extract<LLMProviderEvent, { type: "completed" }>
  ): void {
    if (typeof event.text !== "string" || event.text.trim().length === 0) {
      throw new LLMError("empty-response");
    }

    const assistantMessage: LLMConversationMessage = {
      id: request.assistantMessageId,
      requestId: request.requestId,
      role: "assistant",
      content: event.text,
      createdAt: this.#now()
    };
    conversation.messages = this.#trimHistory([...conversation.messages, assistantMessage]);
    conversation.activeRequest = null;
    this.#refreshSnapshot(conversation);
    this.#emit({
      type: "completed",
      conversationId: conversation.conversationId,
      requestId: request.requestId,
      role: request.role,
      messageId: request.assistantMessageId,
      text: event.text,
      finishReason: event.finishReason,
      usage: event.usage,
      model: event.model.length > 0 ? event.model : this.#provider.model
    });
  }

  #fail(
    conversation: ConversationState,
    request: ActiveRequest,
    error: unknown
  ): void {
    conversation.activeRequest = null;
    this.#refreshSnapshot(conversation);
    request.controller.abort();
    const safeError = toLLMError(error);
    this.#emit({
      type: "error",
      conversationId: conversation.conversationId,
      requestId: request.requestId,
      role: request.role,
      error: safeError.toInfo(),
      partialText: request.partialText
    });
  }

  #emit(event: LLMStreamEvent): void {
    if (this.#listeners.size === 0) return;
    for (const listener of [...this.#listeners]) {
      try {
        listener(event);
      } catch (error) {
        // Do not let one consumer break the request lifecycle or leak its
        // thrown value into an error event. No request data is logged.
        console.error("LLM 事件监听器异常", error instanceof Error ? error.name : "unknown");
      }
    }
  }
}
