import type {
  LLMConversationLimits,
  LLMConversationMessage,
  LLMErrorInfo,
  LLMFinishReason,
  LLMMessage,
  LLMUsage
} from "./llm";

/**
 * V0.0-D2 的跨进程安全类型：作用域、会话/请求身份、快照、事件、上下文输入
 * 与用量。
 *
 * 这些类型不包含 API Key、原始响应、reasoning_content 或会话正文以外的
 * 模型私有数据。员工身份（employeeId）与角色（role）是两个独立概念。
 */

export type ConversationWorkspaceId = string;
export type ConversationEmployeeId = string;
export type ConversationId = string;
export type ConversationRequestId = string;

/** 当前保留的三个角色标签；身份由 employeeId 独立表达。 */
export type ConversationRole = "assistant" | "researcher" | "reviewer";

/**
 * 会话作用域。研究院级主会话必须显式使用 kind:"institute"，不能靠缺少
 * workspaceId 隐式进入全局作用域。
 */
export type ConversationScope =
  | { readonly kind: "workspace"; readonly workspaceId: ConversationWorkspaceId }
  | { readonly kind: "institute" };

/**
 * 一次访问请求携带的受信身份上下文。字段由宿主传给 manager，但真正是否
 * 允许访问必须由注入的 ConversationAccessValidator 决定；manager 不会因为
 * 调用方填了一个 workspaceId 就视为授权。
 */
export interface ConversationAccess {
  readonly scope: ConversationScope;
  readonly employeeId: ConversationEmployeeId;
}

export type ConversationAccessAction =
  | "create"
  | "read"
  | "list"
  | "send"
  | "subscribe"
  | "cancel"
  | "close"
  | "reset"
  | "usage"
  | "release-workspace"
  | "stats";

/**
 * 由可信宿主（例如 IPC 处理层）实现的授权接口。实现应把当前已认证的调用者
 * 身份和 access 关联起来，再按 action 决定；不得直接信任渲染层传来的值。
 * 返回 false 或抛错都按拒绝处理。manager 还会校验会话确实属于该 scope +
 * employeeId。
 */
export interface ConversationAccessValidator {
  isAuthorized(access: ConversationAccess, action: ConversationAccessAction): boolean;
}

/** 一类有来源标记的文本块。source 只是标签，不构成任何权限。 */
export interface ConversationContextBlock {
  readonly source: string;
  readonly content: string;
}

/**
 * 可信上下文：只应由宿主代码/角色配置提供。只有这两类内容会进入 system
 * 消息；它们绝不应直接取自项目文件、历史记忆或模型回答。
 */
export interface ConversationTrustedContext {
  readonly systemConstraints?: readonly ConversationContextBlock[];
  readonly roleDefinition?: readonly ConversationContextBlock[];
}

/**
 * 每轮请求附带的非可信数据。即使由宿主调用 manager 传入，也按资料处理：
 * 只能进入带标记的 user 数据消息，不能成为 system 指令或执行授权。
 */
export interface ConversationTurnContext {
  readonly workspaceFacts?: readonly ConversationContextBlock[];
  readonly memoryReferences?: readonly ConversationContextBlock[];
}

export interface ConversationCreateOptions {
  readonly role: ConversationRole;
  readonly title?: string;
  readonly trustedContext?: ConversationTrustedContext;
}

export interface ConversationSendInput {
  readonly content: string;
  readonly context?: ConversationTurnContext;
}

export interface ConversationContextAssemblyLimits
  extends Pick<LLMConversationLimits, "maxContextChars" | "maxHistoryMessages"> {}

/**
 * 上下文组装器的完整输入，便于未来 squid-mind 之类的边界用测试替身验证。
 * 六个字段刻意分开，调用方不能把检索资料塞进 systemConstraints。
 */
export interface ConversationContextAssemblyInput {
  readonly systemConstraints: readonly ConversationContextBlock[];
  readonly roleDefinition: readonly ConversationContextBlock[];
  readonly workspaceFacts: readonly ConversationContextBlock[];
  readonly memoryReferences: readonly ConversationContextBlock[];
  readonly history: readonly LLMConversationMessage[];
  readonly userInput: string;
  readonly limits: ConversationContextAssemblyLimits;
}

export interface ConversationContextReport {
  readonly maxContextChars: number;
  readonly usedChars: number;
  readonly included: {
    readonly systemConstraintBlocks: number;
    readonly roleDefinitionBlocks: number;
    readonly workspaceFactBlocks: number;
    readonly memoryReferenceBlocks: number;
    readonly historyMessages: number;
    readonly historyTurns: number;
    readonly userInputChars: number;
  };
  readonly omitted: {
    readonly workspaceFactBlocks: number;
    readonly memoryReferenceBlocks: number;
    readonly historyMessages: number;
    readonly historyTurns: number;
  };
}

export interface ConversationContextResult {
  readonly messages: readonly LLMMessage[];
  readonly report: ConversationContextReport;
}

/** 正在生成中的请求在快照里的投影；没有这个字段就表示没有活跃请求。 */
export interface ConversationActiveRequestSnapshot {
  readonly state: "streaming";
  readonly requestId: string;
  readonly userMessageId: string;
  readonly assistantMessageId: string;
  readonly model: string;
  /** 截至本快照 lastSeq 已收到的全部正文；不包含 reasoning。 */
  readonly partialText: string;
  readonly startedAt: number;
  readonly contextEpoch: number;
}

export type ConversationStatus = "idle" | "streaming" | "closed";

/** 请求的显式状态；终态与 ConversationRequestOutcome 相同。 */
export type ConversationRequestState = "streaming" | ConversationRequestOutcome;

export type ConversationCloseReason =
  | "closed"
  | "workspace-released"
  | "manager-disposed";

/** 快照是某一时刻的完整显示状态；lastSeq 是它已包含的最新事件序号。 */
export interface ConversationSnapshot {
  readonly scope: ConversationScope;
  readonly employeeId: ConversationEmployeeId;
  readonly role: ConversationRole;
  readonly conversationId: ConversationId;
  readonly title: string;
  readonly status: ConversationStatus;
  /** 每次 reset 加一。旧 epoch 的请求事件不得再影响新上下文。 */
  readonly contextEpoch: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastSeq: number;
  readonly messages: readonly LLMConversationMessage[];
  readonly activeRequest: ConversationActiveRequestSnapshot | null;
  readonly closeReason?: ConversationCloseReason;
  readonly closedAt?: number;
}

/** listConversations 只返回摘要，不暴露消息正文。 */
export interface ConversationSummary {
  readonly scope: ConversationScope;
  readonly employeeId: ConversationEmployeeId;
  readonly role: ConversationRole;
  readonly conversationId: ConversationId;
  readonly title: string;
  readonly status: ConversationStatus;
  readonly contextEpoch: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastSeq: number;
  readonly messageCount: number;
  readonly activeRequestId: ConversationRequestId | null;
  readonly closeReason?: ConversationCloseReason;
  readonly closedAt?: number;
}

export interface ConversationSendReceipt {
  readonly scope: ConversationScope;
  readonly employeeId: ConversationEmployeeId;
  readonly role: ConversationRole;
  readonly conversationId: ConversationId;
  readonly requestId: ConversationRequestId;
  readonly userMessageId: string;
  readonly assistantMessageId: string;
  readonly contextEpoch: number;
  readonly startedSeq: number;
}

export type ConversationCancellationReason =
  | "requested"
  | "closed"
  | "reset"
  | "workspace-released"
  | "manager-disposed";

interface ConversationEventBase {
  /** 每个 conversation 内严格递增、不重复的事件序号，首次为 1。 */
  readonly seq: number;
  readonly at: number;
  readonly scope: ConversationScope;
  readonly employeeId: ConversationEmployeeId;
  readonly role: ConversationRole;
  readonly conversationId: ConversationId;
  readonly contextEpoch: number;
  /** Request-scoped events include it; context-reset/closed omit it. */
  readonly requestId?: ConversationRequestId;
}

/**
 * D2 流式/生命周期事件。与 D1 的 LLMStreamEvent 不同：每个事件显式带
 * scope/employeeId/seq/contextEpoch，请求相关事件再带 requestId。
 *
 * 每个已接受请求恰好有一个终态事件（completed/cancelled/error）。
 * context-reset 与 closed 是会话级事件，不与请求终态混淆。
 */
export type ConversationEvent =
  | (ConversationEventBase & {
      readonly type: "started";
      readonly requestId: ConversationRequestId;
      readonly userMessageId: string;
      readonly assistantMessageId: string;
      readonly model: string;
    })
  | (ConversationEventBase & {
      readonly type: "text-delta";
      readonly requestId: ConversationRequestId;
      readonly delta: string;
    })
  | (ConversationEventBase & {
      readonly type: "completed";
      readonly requestId: ConversationRequestId;
      readonly messageId: string;
      readonly text: string;
      readonly finishReason: LLMFinishReason;
      readonly usage: LLMUsage | null;
      readonly model: string;
    })
  | (ConversationEventBase & {
      readonly type: "cancelled";
      readonly requestId: ConversationRequestId;
      readonly partialText: string;
      readonly reason: ConversationCancellationReason;
    })
  | (ConversationEventBase & {
      readonly type: "error";
      readonly requestId: ConversationRequestId;
      readonly error: LLMErrorInfo;
      readonly partialText: string;
    })
  | (ConversationEventBase & {
      readonly type: "context-reset";
      readonly clearedMessageCount: number;
    })
  | (ConversationEventBase & {
      readonly type: "closed";
      readonly reason: ConversationCloseReason;
    });

export type ConversationRequestOutcome = "completed" | "cancelled" | "failed";

export type ConversationUsageUnknownReason =
  | "not-reported"
  | "request-not-completed";

/** 单次已结束请求的用量记录；不包含回答正文或 API Key。 */
export interface ConversationRequestUsage {
  readonly requestId: ConversationRequestId;
  readonly conversationId: ConversationId;
  readonly scope: ConversationScope;
  readonly employeeId: ConversationEmployeeId;
  readonly role: ConversationRole;
  readonly contextEpoch: number;
  readonly outcome: ConversationRequestOutcome;
  readonly usage: LLMUsage | null;
  readonly usageUnknownReason: ConversationUsageUnknownReason | null;
  readonly finishReason: LLMFinishReason | null;
  /** 失败时的安全错误信息；成功/取消时为 null。 */
  readonly error: LLMErrorInfo | null;
  readonly model: string;
  readonly startedAt: number;
  readonly finishedAt: number;
}

/**
 * 某一范围的已知用量汇总。
 *
 * knownUsage 只汇总已知记录；requestsWithoutUsage > 0 时 usageComplete 为
 * false。不要把 knownUsage 当成所有请求的完整消耗，更不要把缺失 usage 当 0。
 */
export interface ConversationUsageSummary {
  readonly requests: {
    readonly total: number;
    readonly successful: number;
    readonly failed: number;
    readonly cancelled: number;
  };
  /** 至少一条已知 usage；全部缺失时为 null。可选字段只在所有已知 usage 都提供时汇总。 */
  readonly knownUsage: LLMUsage | null;
  readonly requestsWithUsage: number;
  readonly requestsWithoutUsage: number;
  readonly usageComplete: boolean;
}

/** 无副作用计数，用于验证资源清理；不包含任何会话正文。 */
export interface ConversationManagerStats {
  readonly conversationCount: number;
  readonly idleConversationCount: number;
  readonly streamingConversationCount: number;
  readonly closedConversationCount: number;
  readonly activeRequestCount: number;
  readonly subscriptionCount: number;
  readonly queuedEventCount: number;
  readonly usageRecordCount: number;
}

export interface ConversationSubscription {
  readonly conversationId: ConversationId;
  /** 与 returned snapshot.lastSeq 相同；后续事件 seq 必须大于它。 */
  readonly cursor: number;
  /** 订阅建立时的原子快照，包含活跃请求的当前 partialText。 */
  readonly snapshot: ConversationSnapshot;
  unsubscribe(): void;
}
