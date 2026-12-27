import { randomUUID } from "node:crypto";
import type {
  LLMConversationLimits,
  LLMConversationMessage,
  LLMErrorInfo,
  LLMFinishReason,
  LLMMessage,
  LLMUsage
} from "../../shared/llm";
import { DEFAULT_LLM_LIMITS } from "../../shared/llm";
import type {
  ConversationAccess,
  ConversationAccessAction,
  ConversationAccessValidator,
  ConversationActiveRequestSnapshot,
  ConversationCloseReason,
  ConversationContextBlock,
  ConversationCreateOptions,
  ConversationEvent,
  ConversationManagerStats,
  ConversationRequestOutcome,
  ConversationRequestUsage,
  ConversationRole,
  ConversationSendInput,
  ConversationSendReceipt,
  ConversationSnapshot,
  ConversationSummary,
  ConversationSubscription,
  ConversationUsageSummary,
  ConversationUsageUnknownReason
} from "../../shared/llmConversation";
import { assembleConversationContext, trimConversationHistoryToTurns } from "./conversationContext";
import { cloneUsage, deepFreeze, isRecord } from "./conversationUtils";
import type { CredentialStore } from "./credentialStore";
import { LLMError, toLLMError } from "./errors";
import type { LLMChatRequest, LLMProvider, LLMProviderEvent } from "./provider";
import { ConversationUsageLedger } from "./usageLedger";

export const DEFAULT_MAX_CONVERSATIONS = 128;
export const DEFAULT_MAX_ACTIVE_REQUESTS = 8;
export const DEFAULT_MAX_SUBSCRIPTIONS_PER_CONVERSATION = 32;

const MAX_IDENTIFIER_CHARS = 512;
const MAX_TITLE_CHARS = 200;
const CONVERSATION_ROLES: readonly ConversationRole[] = [
  "assistant",
  "researcher",
  "reviewer"
];

export interface ConversationManagerOptions {
  readonly provider: LLMProvider;
  readonly credentialStore: CredentialStore;
  readonly accessValidator: ConversationAccessValidator;
  readonly limits?: Partial<LLMConversationLimits>;
  /** 默认 true；false 时单次请求使用非流式 JSON 响应。 */
  readonly stream?: boolean;
  /** 供虚拟时间测试和可重复时间戳使用；默认 Date.now。 */
  readonly now?: () => number;
  readonly maxConversations?: number;
  readonly maxActiveRequests?: number;
  readonly maxSubscriptionsPerConversation?: number;
}

interface ActiveRequestState {
  readonly requestId: string;
  readonly userMessageId: string;
  readonly assistantMessageId: string;
  readonly controller: AbortController;
  readonly startedAt: number;
  readonly contextEpoch: number;
  readonly model: string;
  partialText: string;
}

type ConversationRecordState =
  | { readonly kind: "idle" }
  | { readonly kind: "streaming"; readonly request: ActiveRequestState }
  | {
      readonly kind: "closed";
      readonly reason: ConversationCloseReason;
      readonly closedAt: number;
    };

interface ConversationSubscriptionRecord {
  readonly listener: (event: ConversationEvent) => unknown;
  readonly access: ConversationAccess;
  readonly record: ConversationRecord;
  active: boolean;
}

interface ConversationRecord {
  readonly conversationId: string;
  readonly scope: ConversationAccess["scope"];
  readonly employeeId: string;
  readonly role: ConversationRole;
  readonly title: string;
  readonly systemConstraints: readonly ConversationContextBlock[];
  readonly roleDefinition: readonly ConversationContextBlock[];
  readonly createdAt: number;
  updatedAt: number;
  contextEpoch: number;
  seq: number;
  messages: LLMConversationMessage[];
  state: ConversationRecordState;
  readonly subscriptions: Set<ConversationSubscriptionRecord>;
}

interface QueuedConversationEvent {
  readonly event: ConversationEvent;
  readonly targets: readonly ConversationSubscriptionRecord[];
}

interface UsageRecordFields {
  readonly outcome: ConversationRequestOutcome;
  readonly usage: LLMUsage | null;
  readonly usageUnknownReason: ConversationUsageUnknownReason | null;
  readonly finishReason: LLMFinishReason | null;
  readonly error: LLMErrorInfo | null;
}

function isConversationRole(value: unknown): value is ConversationRole {
  return typeof value === "string" && CONVERSATION_ROLES.includes(value as ConversationRole);
}

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_IDENTIFIER_CHARS
  );
}

function scopeEquals(a: ConversationAccess["scope"], b: ConversationAccess["scope"]): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "institute") return true;
  if (b.kind !== "workspace") return false;
  return a.workspaceId === b.workspaceId;
}

function positiveIntegerOption(
  value: number | undefined,
  fallback: number,
  label: string
): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} 必须是正整数。`);
  }
  return value;
}

function normalizeManagerLimits(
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
    throw new RangeError("ConversationManager limits 必须为正数（或正整数）。");
  }
  if (limits.maxMessageChars > limits.maxContextChars) {
    throw new RangeError("maxMessageChars 不能大于 maxContextChars。");
  }
  if (limits.maxHistoryMessages < 2) {
    throw new RangeError(
      "ConversationManager 需要 maxHistoryMessages >= 2，才能保持完整 user/assistant 轮次。"
    );
  }
  return limits;
}

function normalizeAccess(access: unknown): ConversationAccess {
  if (!isRecord(access) || !isRecord(access.scope)) {
    throw new LLMError("invalid-request", "访问作用域不合法。");
  }
  const rawScope = access.scope;
  let scope: ConversationAccess["scope"];
  if (rawScope.kind === "workspace") {
    if (!isIdentifier(rawScope.workspaceId)) {
      throw new LLMError("invalid-request", "访问作用域不合法。");
    }
    scope = { kind: "workspace", workspaceId: rawScope.workspaceId };
  } else if (rawScope.kind === "institute") {
    scope = { kind: "institute" };
  } else {
    throw new LLMError("invalid-request", "访问作用域不合法。");
  }
  if (!isIdentifier(access.employeeId)) {
    throw new LLMError("invalid-request", "员工身份不合法。");
  }
  return deepFreeze({ scope, employeeId: access.employeeId });
}

function normalizeContextBlocks(
  value: unknown,
  label: string
): readonly ConversationContextBlock[] {
  if (value === undefined) return deepFreeze([]);
  if (!Array.isArray(value)) {
    throw new LLMError("invalid-request", `${label} 必须是上下文块数组。`);
  }
  const blocks: ConversationContextBlock[] = [];
  for (const candidate of value) {
    if (
      !isRecord(candidate) ||
      typeof candidate.source !== "string" ||
      typeof candidate.content !== "string"
    ) {
      throw new LLMError("invalid-request", `${label} 的上下文块格式不正确。`);
    }
    blocks.push({ source: candidate.source, content: candidate.content });
  }
  return deepFreeze(blocks);
}

function normalizeTrustedContext(
  value: unknown
): { readonly systemConstraints: readonly ConversationContextBlock[]; readonly roleDefinition: readonly ConversationContextBlock[] } {
  if (value === undefined) {
    return { systemConstraints: deepFreeze([]), roleDefinition: deepFreeze([]) };
  }
  if (!isRecord(value)) {
    throw new LLMError("invalid-request", "可信上下文格式不正确。");
  }
  return {
    systemConstraints: normalizeContextBlocks(value.systemConstraints, "systemConstraints"),
    roleDefinition: normalizeContextBlocks(value.roleDefinition, "roleDefinition")
  };
}

function normalizeTurnContext(
  value: unknown
): { readonly workspaceFacts: readonly ConversationContextBlock[]; readonly memoryReferences: readonly ConversationContextBlock[] } {
  if (value === undefined) {
    return { workspaceFacts: deepFreeze([]), memoryReferences: deepFreeze([]) };
  }
  if (!isRecord(value)) {
    throw new LLMError("invalid-request", "回合上下文格式不正确。");
  }
  return {
    workspaceFacts: normalizeContextBlocks(value.workspaceFacts, "workspaceFacts"),
    memoryReferences: normalizeContextBlocks(value.memoryReferences, "memoryReferences")
  };
}

function normalizeTitle(value: unknown): string {
  if (value === undefined) return "未命名会话";
  if (typeof value !== "string") {
    throw new LLMError("invalid-request", "会话标题不合法。");
  }
  const title = value.trim();
  if (title.length === 0) return "未命名会话";
  if (title.length > MAX_TITLE_CHARS) {
    throw new LLMError("invalid-request", `会话标题不能超过 ${MAX_TITLE_CHARS} 个字符。`);
  }
  return title;
}

/**
 * D2 scope-aware conversation manager.
 *
 * 一个 conversation 属于一个明确 scope 和一个 employeeId（employee 是身份，
 * 不是 role）。所有对外操作先经过注入的 accessValidator，再检查会话归属；
 * 未授权访问不会通过快照、列表或事件泄露会话是否存在。
 *
 * 生命周期沿用 D1 的语义（user 立即写入，只有 successful completed 才写
 * assistant；取消/错误 partial 不进入上下文），但新增：
 * - 作用域隔离与多会话管理；
 * - 完整 turn 的上下文裁剪（不会产生孤立 assistant）；
 * - 每个 conversation 的递增事件 seq + 可恢复快照；
 * - 重入安全的事件队列、显式状态联合；
 * - 资源计数上限与用量账本。
 *
 * 本类复用 D1 的 LLMProvider / CredentialStore / LLMError / usage / 流式
 * provider 契约，但 D1 的 role-keyed ConversationService 保持原样以保持
 * 兼容（D1 的直接调用方不应迁移到它的内部 Map）。
 */
export class ConversationManager {
  readonly #provider: LLMProvider;
  readonly #credentialStore: CredentialStore;
  readonly #accessValidator: ConversationAccessValidator;
  readonly #limits: LLMConversationLimits;
  readonly #stream: boolean;
  readonly #now: () => number;
  readonly #maxConversations: number;
  readonly #maxActiveRequests: number;
  readonly #maxSubscriptionsPerConversation: number;
  readonly #conversations = new Map<string, ConversationRecord>();
  readonly #usageLedger = new ConversationUsageLedger();

  #eventQueue: QueuedConversationEvent[] = [];
  #draining = false;
  #batchDepth = 0;
  #disposed = false;

  constructor(options: ConversationManagerOptions) {
    this.#provider = options.provider;
    this.#credentialStore = options.credentialStore;
    this.#accessValidator = options.accessValidator;
    this.#limits = deepFreeze(normalizeManagerLimits(options.limits));
    this.#stream = options.stream ?? true;
    this.#now = options.now ?? (() => Date.now());
    this.#maxConversations = positiveIntegerOption(
      options.maxConversations,
      DEFAULT_MAX_CONVERSATIONS,
      "maxConversations"
    );
    this.#maxActiveRequests = positiveIntegerOption(
      options.maxActiveRequests,
      DEFAULT_MAX_ACTIVE_REQUESTS,
      "maxActiveRequests"
    );
    this.#maxSubscriptionsPerConversation = positiveIntegerOption(
      options.maxSubscriptionsPerConversation,
      DEFAULT_MAX_SUBSCRIPTIONS_PER_CONVERSATION,
      "maxSubscriptionsPerConversation"
    );
  }

  get limits(): LLMConversationLimits {
    return this.#limits;
  }

  createConversation(
    access: ConversationAccess,
    options: ConversationCreateOptions
  ): ConversationSnapshot {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "create");
    if (!isRecord(options)) {
      throw new LLMError("invalid-request", "创建会话参数不合法。");
    }
    if (!isConversationRole(options.role)) {
      throw new LLMError("invalid-request", "未知的会话角色。");
    }
    const title = normalizeTitle(options.title);
    const trusted = normalizeTrustedContext(options.trustedContext);
    if (this.#conversations.size >= this.#maxConversations) {
      throw new LLMError("capacity-exceeded", "当前会话数量已达上限。");
    }

    const conversationId = this.#newId("conversation");
    const createdAt = this.#now();
    const record: ConversationRecord = {
      conversationId,
      scope: normalizedAccess.scope,
      employeeId: normalizedAccess.employeeId,
      role: options.role,
      title,
      systemConstraints: trusted.systemConstraints,
      roleDefinition: trusted.roleDefinition,
      createdAt,
      updatedAt: createdAt,
      contextEpoch: 0,
      seq: 0,
      messages: [],
      state: { kind: "idle" },
      subscriptions: new Set()
    };
    this.#conversations.set(conversationId, record);
    return this.#snapshot(record);
  }

  getConversation(
    access: ConversationAccess,
    conversationId: string
  ): ConversationSnapshot {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "read");
    const record = this.#requireConversation(normalizedAccess, conversationId);
    return this.#snapshot(record);
  }

  /**
   * 只校验当前 send 授权和会话归属，不写入消息、不启动生成、不产生事件。
   * 供幂等适配器在读取已有发送回执前复用 manager 的同一权威 validator。
   */
  assertSendAccess(
    access: ConversationAccess,
    conversationId: string
  ): void {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "send");
    this.#requireConversation(normalizedAccess, conversationId);
  }

  listConversations(access: ConversationAccess): readonly ConversationSummary[] {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "list");
    const summaries: ConversationSummary[] = [];
    for (const record of this.#conversations.values()) {
      if (
        record.employeeId === normalizedAccess.employeeId &&
        scopeEquals(record.scope, normalizedAccess.scope)
      ) {
        summaries.push(this.#summary(record));
      }
    }
    summaries.sort(
      (a, b) =>
        a.createdAt - b.createdAt ||
        a.conversationId.localeCompare(b.conversationId)
    );
    return deepFreeze(summaries);
  }

  subscribe(
    access: ConversationAccess,
    conversationId: string,
    listener: (event: ConversationEvent) => unknown
  ): ConversationSubscription {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "subscribe");
    if (typeof listener !== "function") {
      throw new LLMError("invalid-request", "事件监听器必须是函数。");
    }
    const record = this.#requireConversation(normalizedAccess, conversationId);
    if (record.state.kind === "closed") throw new LLMError("conversation-closed");
    if (record.subscriptions.size >= this.#maxSubscriptionsPerConversation) {
      throw new LLMError("capacity-exceeded", "当前会话的订阅数已达上限。");
    }

    // Snapshot and registration are atomic in the single-threaded JS turn:
    // all events reflected in snapshot.lastSeq have already mutated state, and
    // this new subscriber is not a target of events that were already queued.
    const snapshot = this.#snapshot(record);
    const subscription: ConversationSubscriptionRecord = {
      listener,
      access: normalizedAccess,
      record,
      active: true
    };
    record.subscriptions.add(subscription);

    const unsubscribe = (): void => {
      this.#removeSubscription(subscription);
    };
    return deepFreeze<ConversationSubscription>({
      conversationId: record.conversationId,
      cursor: snapshot.lastSeq,
      snapshot,
      unsubscribe
    });
  }

  sendMessage(
    access: ConversationAccess,
    conversationId: string,
    input: ConversationSendInput
  ): ConversationSendReceipt {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "send");
    const record = this.#requireConversation(normalizedAccess, conversationId);

    if (!isRecord(input) || typeof input.content !== "string") {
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
    const turnContext = normalizeTurnContext(input.context);

    const currentState = record.state;
    if (currentState.kind === "closed") throw new LLMError("conversation-closed");
    if (currentState.kind === "streaming") throw new LLMError("conversation-busy");
    if (this.#countActiveRequests() >= this.#maxActiveRequests) {
      throw new LLMError("capacity-exceeded", "当前并发请求数量已达上限。");
    }

    const requestId = this.#newId("request");
    const userMessageId = this.#newId("user-message");
    const assistantMessageId = this.#newId("assistant-message");
    const userMessage: LLMConversationMessage = {
      id: userMessageId,
      requestId,
      role: "user",
      content,
      createdAt: this.#now()
    };

    // Apply the message-count limit in complete turns before assembling the
    // request context. The user input must remain fully present; it is passed
    // separately and is never subject to history truncation.
    const prospectiveMessages = trimConversationHistoryToTurns(
      [...record.messages, userMessage],
      this.#limits.maxHistoryMessages
    );
    const historyForAssembly = prospectiveMessages.filter(
      (message) => message.id !== userMessageId
    );
    const context = assembleConversationContext({
      systemConstraints: record.systemConstraints,
      roleDefinition: record.roleDefinition,
      workspaceFacts: turnContext.workspaceFacts,
      memoryReferences: turnContext.memoryReferences,
      history: historyForAssembly,
      userInput: content,
      limits: {
        maxContextChars: this.#limits.maxContextChars,
        maxHistoryMessages: this.#limits.maxHistoryMessages
      }
    });

    const request: ActiveRequestState = {
      requestId,
      userMessageId,
      assistantMessageId,
      controller: new AbortController(),
      startedAt: this.#now(),
      contextEpoch: record.contextEpoch,
      model: this.#provider.model,
      partialText: ""
    };

    record.messages = prospectiveMessages;
    record.state = { kind: "streaming", request };

    const startedSeq = this.#emit(record, (seq, at) => ({
      seq,
      at,
      ...this.#envelope(record),
      type: "started",
      requestId,
      userMessageId,
      assistantMessageId,
      model: request.model
    }));

    // A listener may have cancelled the request and/or started another one
    // during "started". Only run the request if it is still the current one.
    if (
      record.state.kind === "streaming" &&
      record.state.request === request
    ) {
      void this.#run(record, request, context.messages).catch(() => {
        // #run must never reject. This is a last-resort guard so a background
        // request can never produce an unhandled rejection.
      });
    }

    return {
      scope: normalizedAccess.scope,
      employeeId: normalizedAccess.employeeId,
      role: record.role,
      conversationId: record.conversationId,
      requestId,
      userMessageId,
      assistantMessageId,
      contextEpoch: request.contextEpoch,
      startedSeq
    };
  }

  cancelRequest(
    access: ConversationAccess,
    conversationId: string,
    requestId: string
  ): boolean {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "cancel");
    const record = this.#requireConversation(normalizedAccess, conversationId);
    const state = record.state;
    if (state.kind !== "streaming" || typeof requestId !== "string") return false;
    if (state.request.requestId !== requestId) return false;

    // Commit the state, ledger entry and terminal event before calling
    // abort(): an abort listener may synchronously close, release or dispose
    // the conversation/manager. The terminal is already in the queue, so it
    // is delivered before any event produced by that re-entrant operation.
    this.#batch(() => {
      record.state = { kind: "idle" };
      this.#recordCancelled(record, state.request, "requested");
      state.request.controller.abort();
    });
    return true;
  }

  closeConversation(
    access: ConversationAccess,
    conversationId: string
  ): boolean {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "close");
    const record = this.#requireConversation(normalizedAccess, conversationId);
    if (record.state.kind === "closed") return false;
    this.#batch(() => {
      this.#closeOpenRecord(record, "closed");
    });
    return true;
  }

  resetConversation(access: ConversationAccess, conversationId: string): void {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "reset");
    const record = this.#requireConversation(normalizedAccess, conversationId);
    if (record.state.kind === "closed") throw new LLMError("conversation-closed");

    const oldEpoch = record.contextEpoch;
    const active =
      record.state.kind === "streaming" ? record.state.request : null;
    const clearedMessageCount = record.messages.length;

    this.#batch(() => {
      record.state = { kind: "idle" };
      record.messages = [];
      record.contextEpoch = oldEpoch + 1;
      if (active !== null) {
        this.#recordCancelled(record, active, "reset");
      }
      this.#emit(record, (seq, at) => ({
        seq,
        at,
        ...this.#envelope(record),
        type: "context-reset",
        clearedMessageCount
      }));
      // Abort only after cancelled(old epoch) + context-reset(new epoch) are
      // committed, so a synchronous abort listener cannot skip either event.
      if (active !== null) active.controller.abort();
    });
  }

  /**
   * 释放整个工作区的会话资源（所有员工）。返回移除的会话数量。
   * 该操作需要 workspace scope 与 release-workspace 授权；usage 账本不删除。
   */
  releaseWorkspace(access: ConversationAccess): number {
    this.#assertLive();
    const normalizedAccess = normalizeAccess(access);
    if (normalizedAccess.scope.kind !== "workspace") {
      throw new LLMError("invalid-request", "释放工作区需要 workspace 作用域。");
    }
    if (!this.#isAuthorized(normalizedAccess, "release-workspace")) {
      throw new LLMError("access-denied");
    }

    const records = [...this.#conversations.values()].filter((record) =>
      scopeEquals(record.scope, normalizedAccess.scope)
    );
    this.#batch(() => {
      for (const record of records) {
        if (record.state.kind !== "closed") {
          this.#closeOpenRecord(record, "workspace-released");
        }
        record.subscriptions.clear();
        this.#conversations.delete(record.conversationId);
      }
    });
    return records.length;
  }

  /** 释放整个 manager。幂等；之后所有会话操作都会以 invalid-request 失败。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#batch(() => {
      for (const record of this.#conversations.values()) {
        if (record.state.kind !== "closed") {
          this.#closeOpenRecord(record, "manager-disposed");
        }
        record.subscriptions.clear();
      }
      this.#conversations.clear();
      this.#usageLedger.clear();
    });
  }

  getRequestUsage(
    access: ConversationAccess,
    requestId: string
  ): ConversationRequestUsage | null {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "usage");
    if (typeof requestId !== "string") return null;
    const entry = this.#usageLedger.get(requestId);
    if (entry === null) return null;
    if (entry.employeeId !== normalizedAccess.employeeId) return null;
    if (
      normalizedAccess.scope.kind === "workspace" &&
      !scopeEquals(entry.scope, normalizedAccess.scope)
    ) {
      return null;
    }
    return entry;
  }

  getConversationUsage(
    access: ConversationAccess,
    conversationId: string
  ): ConversationUsageSummary {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "usage");
    const records = this.#usageLedger
      .getAll()
      .filter((entry) => entry.conversationId === conversationId);
    if (records.length > 0) {
      const first = records[0];
      if (first === undefined) throw new LLMError("conversation-not-found");
      if (first.employeeId !== normalizedAccess.employeeId) {
        throw new LLMError("conversation-not-found");
      }
      if (
        normalizedAccess.scope.kind === "workspace" &&
        !scopeEquals(first.scope, normalizedAccess.scope)
      ) {
        throw new LLMError("conversation-not-found");
      }
      return this.#usageLedger.summarize(
        (entry) => entry.conversationId === conversationId
      );
    }

    const record = this.#conversations.get(conversationId);
    if (
      record === undefined ||
      record.employeeId !== normalizedAccess.employeeId ||
      (normalizedAccess.scope.kind === "workspace" &&
        !scopeEquals(record.scope, normalizedAccess.scope))
    ) {
      throw new LLMError("conversation-not-found");
    }
    return this.#usageLedger.summarize(
      (entry) => entry.conversationId === conversationId
    );
  }

  /**
   * 单个员工的用量。workspace scope 下只统计该工作区内；institute scope 下
   * 统计该员工在当前 run 的所有 workspace / institute 会话。
   */
  getEmployeeUsage(access: ConversationAccess): ConversationUsageSummary {
    this.#assertLive();
    const normalizedAccess = this.#accessFor(access, "usage");
    if (normalizedAccess.scope.kind === "workspace") {
      return this.#usageLedger.summarize(
        (entry) =>
          entry.employeeId === normalizedAccess.employeeId &&
          scopeEquals(entry.scope, normalizedAccess.scope)
      );
    }
    return this.#usageLedger.summarize(
      (entry) => entry.employeeId === normalizedAccess.employeeId
    );
  }

  /** 整个 workspace 的聚合用量；需要 workspace scope 的 usage 授权。 */
  getWorkspaceUsage(access: ConversationAccess): ConversationUsageSummary {
    this.#assertLive();
    const normalizedAccess = normalizeAccess(access);
    if (normalizedAccess.scope.kind !== "workspace") {
      throw new LLMError("invalid-request", "工作区用量查询需要 workspace 作用域。");
    }
    if (!this.#isAuthorized(normalizedAccess, "usage")) {
      throw new LLMError("access-denied");
    }
    return this.#usageLedger.summarize((entry) =>
      scopeEquals(entry.scope, normalizedAccess.scope)
    );
  }

  /** 当前 run 的全局聚合用量；需要显式 institute scope 与 usage 授权。 */
  getRunUsage(access: ConversationAccess): ConversationUsageSummary {
    this.#assertLive();
    const normalizedAccess = normalizeAccess(access);
    if (normalizedAccess.scope.kind !== "institute") {
      throw new LLMError("invalid-request", "当前运行周期总计查询需要 institute 作用域。");
    }
    if (!this.#isAuthorized(normalizedAccess, "usage")) {
      throw new LLMError("access-denied");
    }
    return this.#usageLedger.summarize();
  }

  /**
   * 仅返回计数，不包含任何会话正文/ID/密钥。允许在 dispose 之后调用，以便
   * 验证资源已清空；仍需通过 stats 授权。
   */
  getManagerStats(access: ConversationAccess): ConversationManagerStats {
    const normalizedAccess = normalizeAccess(access);
    if (!this.#isAuthorized(normalizedAccess, "stats")) {
      throw new LLMError("access-denied");
    }
    let idle = 0;
    let streaming = 0;
    let closed = 0;
    let subscriptions = 0;
    for (const record of this.#conversations.values()) {
      if (record.state.kind === "idle") idle += 1;
      else if (record.state.kind === "streaming") streaming += 1;
      else closed += 1;
      subscriptions += record.subscriptions.size;
    }
    return deepFreeze({
      conversationCount: this.#conversations.size,
      idleConversationCount: idle,
      streamingConversationCount: streaming,
      closedConversationCount: closed,
      activeRequestCount: streaming,
      subscriptionCount: subscriptions,
      queuedEventCount: this.#eventQueue.length,
      usageRecordCount: this.#usageLedger.size
    });
  }

  #assertLive(): void {
    if (this.#disposed) {
      throw new LLMError("invalid-request", "ConversationManager 已释放。");
    }
  }

  #isAuthorized(
    access: ConversationAccess,
    action: ConversationAccessAction
  ): boolean {
    try {
      return this.#accessValidator.isAuthorized(access, action) === true;
    } catch {
      return false;
    }
  }

  #accessFor(
    access: unknown,
    action: ConversationAccessAction
  ): ConversationAccess {
    const normalized = normalizeAccess(access);
    if (!this.#isAuthorized(normalized, action)) {
      throw new LLMError("access-denied");
    }
    return normalized;
  }

  #requireConversation(
    access: ConversationAccess,
    conversationId: string
  ): ConversationRecord {
    if (typeof conversationId !== "string" || conversationId.length === 0) {
      throw new LLMError("invalid-request", "会话 ID 不合法。");
    }
    const record = this.#conversations.get(conversationId);
    if (
      record === undefined ||
      record.employeeId !== access.employeeId ||
      !scopeEquals(record.scope, access.scope)
    ) {
      // Do not reveal whether the ID exists for another scope/employee.
      throw new LLMError("conversation-not-found");
    }
    return record;
  }

  #newId(prefix: string): string {
    return `${prefix}-${randomUUID()}`;
  }

  #countActiveRequests(): number {
    let count = 0;
    for (const record of this.#conversations.values()) {
      if (record.state.kind === "streaming") count += 1;
    }
    return count;
  }

  #envelope(
    record: ConversationRecord,
    contextEpoch: number = record.contextEpoch
  ): {
    readonly scope: ConversationAccess["scope"];
    readonly employeeId: string;
    readonly role: ConversationRole;
    readonly conversationId: string;
    readonly contextEpoch: number;
  } {
    return {
      scope: record.scope,
      employeeId: record.employeeId,
      role: record.role,
      conversationId: record.conversationId,
      contextEpoch
    };
  }

  #snapshot(record: ConversationRecord): ConversationSnapshot {
    const state = record.state;
    let activeRequest: ConversationActiveRequestSnapshot | null = null;
    if (state.kind === "streaming") {
      activeRequest = {
        state: "streaming",
        requestId: state.request.requestId,
        userMessageId: state.request.userMessageId,
        assistantMessageId: state.request.assistantMessageId,
        model: state.request.model,
        partialText: state.request.partialText,
        startedAt: state.request.startedAt,
        contextEpoch: state.request.contextEpoch
      };
    }
    const snapshot: ConversationSnapshot = {
      scope: record.scope,
      employeeId: record.employeeId,
      role: record.role,
      conversationId: record.conversationId,
      title: record.title,
      status:
        state.kind === "streaming"
          ? "streaming"
          : state.kind === "closed"
            ? "closed"
            : "idle",
      contextEpoch: record.contextEpoch,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      lastSeq: record.seq,
      messages: [...record.messages],
      activeRequest,
      ...(state.kind === "closed"
        ? { closeReason: state.reason, closedAt: state.closedAt }
        : {})
    };
    return deepFreeze(snapshot);
  }

  #summary(record: ConversationRecord): ConversationSummary {
    const state = record.state;
    const summary: ConversationSummary = {
      scope: record.scope,
      employeeId: record.employeeId,
      role: record.role,
      conversationId: record.conversationId,
      title: record.title,
      status:
        state.kind === "streaming"
          ? "streaming"
          : state.kind === "closed"
            ? "closed"
            : "idle",
      contextEpoch: record.contextEpoch,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      lastSeq: record.seq,
      messageCount: record.messages.length,
      activeRequestId:
        state.kind === "streaming" ? state.request.requestId : null,
      ...(state.kind === "closed"
        ? { closeReason: state.reason, closedAt: state.closedAt }
        : {})
    };
    return deepFreeze(summary);
  }

  #emit(
    record: ConversationRecord,
    build: (seq: number, at: number) => ConversationEvent
  ): number {
    const seq = record.seq + 1;
    record.seq = seq;
    const at = this.#now();
    const event = deepFreeze(build(seq, at));
    record.updatedAt = at;
    const targets = [...record.subscriptions];
    this.#eventQueue.push({ event, targets });
    if (this.#batchDepth === 0) this.#drainEvents();
    return seq;
  }

  #batch<T>(operation: () => T): T {
    this.#batchDepth += 1;
    try {
      return operation();
    } finally {
      this.#batchDepth -= 1;
      if (this.#batchDepth === 0) this.#drainEvents();
    }
  }

  #drainEvents(): void {
    if (this.#draining) return;
    this.#draining = true;
    try {
      while (this.#eventQueue.length > 0) {
        const queued = this.#eventQueue.shift();
        if (queued === undefined) break;
        for (const subscription of queued.targets) {
          if (!subscription.active) continue;
          if (!this.#isAuthorized(subscription.access, "subscribe")) {
            this.#removeSubscription(subscription);
            continue;
          }
          let result: unknown;
          try {
            result = subscription.listener(queued.event);
          } catch (error) {
            this.#reportListenerFailure(error);
            continue;
          }
          // Do not await the listener: synchronous dispatch order must stay
          // unchanged. A rejected promise returned by an async listener gets
          // its own rejection handler so strict unhandled-rejection mode is
          // not tripped; other subscribers and the request lifecycle continue.
          this.#observeListenerResult(result);
        }
      }
    } finally {
      this.#draining = false;
    }
  }

  #removeSubscription(subscription: ConversationSubscriptionRecord): void {
    if (!subscription.active) return;
    subscription.active = false;
    subscription.record.subscriptions.delete(subscription);
  }

  /** Only the error name is logged; never listener data, messages or stacks. */
  #reportListenerFailure(error: unknown): void {
    try {
      console.error(
        "ConversationManager 监听器异常",
        error instanceof Error ? error.name : "unknown"
      );
    } catch {
      // Diagnostics must not break event delivery.
    }
  }

  /**
   * Attach a rejection handler to thenables returned by a listener without
   * awaiting them. Non-thenables (the normal synchronous case) are ignored.
   */
  #observeListenerResult(result: unknown): void {
    if (result === null || (typeof result !== "object" && typeof result !== "function")) {
      return;
    }
    try {
      if (typeof (result as { readonly then?: unknown }).then !== "function") return;
      void Promise.resolve(result).catch((error: unknown) => {
        this.#reportListenerFailure(error);
      });
    } catch (error) {
      this.#reportListenerFailure(error);
    }
  }

  #recordUsage(
    record: ConversationRecord,
    request: ActiveRequestState,
    fields: UsageRecordFields
  ): void {
    this.#usageLedger.record({
      requestId: request.requestId,
      conversationId: record.conversationId,
      scope: record.scope,
      employeeId: record.employeeId,
      role: record.role,
      contextEpoch: request.contextEpoch,
      outcome: fields.outcome,
      usage: fields.usage,
      usageUnknownReason: fields.usageUnknownReason,
      finishReason: fields.finishReason,
      error: fields.error,
      model: request.model,
      startedAt: request.startedAt,
      finishedAt: this.#now()
    });
  }

  /**
   * Commit a cancelled request's ledger entry and terminal event. The caller
   * must be inside #batch and must call request.controller.abort() only after
   * this returns (and after any conversation-level event is queued). An abort
   * listener can synchronously mutate the manager; it must never be able to
   * remove subscribers before this terminal event is queued.
   */
  #recordCancelled(
    record: ConversationRecord,
    request: ActiveRequestState,
    reason: "requested" | "closed" | "reset" | "workspace-released" | "manager-disposed"
  ): void {
    this.#recordUsage(record, request, {
      outcome: "cancelled",
      usage: null,
      usageUnknownReason: "request-not-completed",
      finishReason: null,
      error: null
    });
    this.#emit(record, (seq, at) => ({
      seq,
      at,
      ...this.#envelope(record, request.contextEpoch),
      type: "cancelled",
      requestId: request.requestId,
      partialText: request.partialText,
      reason
    }));
  }

  /** Must be called inside #batch; removes all current subscriptions after
   * queuing both terminal events. */
  #closeOpenRecord(
    record: ConversationRecord,
    reason: ConversationCloseReason
  ): void {
    if (record.state.kind === "closed") return;
    const active =
      record.state.kind === "streaming" ? record.state.request : null;
    record.state = { kind: "closed", reason, closedAt: this.#now() };
    if (active !== null) {
      this.#recordCancelled(record, active, reason);
    }
    this.#emit(record, (seq, at) => ({
      seq,
      at,
      ...this.#envelope(record),
      type: "closed",
      reason
    }));
    record.subscriptions.clear();
    // The cancelled + closed events have already captured their delivery
    // targets and are queued. Notify abort listeners only now.
    if (active !== null) active.controller.abort();
  }

  async #run(
    record: ConversationRecord,
    request: ActiveRequestState,
    contextMessages: readonly LLMMessage[]
  ): Promise<void> {
    const isCurrent = (): boolean => {
      const state = record.state;
      return (
        this.#conversations.get(record.conversationId) === record &&
        state.kind === "streaming" &&
        state.request === request
      );
    };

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
            this.#emit(record, (seq, at) => ({
              seq,
              at,
              ...this.#envelope(record),
              type: "text-delta",
              requestId: request.requestId,
              delta: event.delta
            }));
            if (!isCurrent()) return;
            continue;
          }
          if (event.type === "completed") {
            this.#complete(record, request, event);
            completed = true;
            return;
          }
          throw new LLMError("invalid-response");
        }
      });

      if (completed) return;
      if (!isCurrent()) return;
      throw new LLMError("stream-interrupted");
    } catch (error) {
      if (!isCurrent()) return;
      this.#fail(record, request, error);
    }
  }

  #complete(
    record: ConversationRecord,
    request: ActiveRequestState,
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
    record.messages = trimConversationHistoryToTurns(
      [...record.messages, assistantMessage],
      this.#limits.maxHistoryMessages
    );
    record.state = { kind: "idle" };
    this.#recordUsage(record, request, {
      outcome: "completed",
      usage: event.usage,
      usageUnknownReason: event.usage === null ? "not-reported" : null,
      finishReason: event.finishReason,
      error: null
    });
    this.#emit(record, (seq, at) => ({
      seq,
      at,
      ...this.#envelope(record),
      type: "completed",
      requestId: request.requestId,
      messageId: request.assistantMessageId,
      text: event.text,
      finishReason: event.finishReason,
      usage: event.usage === null ? null : cloneUsage(event.usage),
      model: event.model.length > 0 ? event.model : this.#provider.model
    }));
  }

  #fail(
    record: ConversationRecord,
    request: ActiveRequestState,
    error: unknown
  ): void {
    const safeError = toLLMError(error);
    this.#batch(() => {
      record.state = { kind: "idle" };
      this.#recordUsage(record, request, {
        outcome: "failed",
        usage: null,
        usageUnknownReason: "request-not-completed",
        finishReason: null,
        error: safeError.toInfo()
      });
      this.#emit(record, (seq, at) => ({
        seq,
        at,
        ...this.#envelope(record),
        type: "error",
        requestId: request.requestId,
        error: safeError.toInfo(),
        partialText: request.partialText
      }));
      // Commit failed state + error event before notifying abort listeners.
      request.controller.abort();
    });
  }
}
