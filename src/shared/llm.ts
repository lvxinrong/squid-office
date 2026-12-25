import type { EmployeeId } from "./world";

/**
 * V0.0-D1 LLM 基础层的跨进程公共类型。
 *
 * 这里只放可以安全穿越主进程/渲染进程边界的内容：没有 API Key、没有
 * provider 原始响应体、没有 reasoning_content。主进程内部实现位于
 * src/main/llm/**。
 */

/** 对话按固定员工角色隔离；V0.0-D1 只把 assistant 接到真实模型。 */
export type LLMConversationRole = EmployeeId;

export type LLMMessageRole = "system" | "user" | "assistant";

/** 发送给模型的纯文本消息。 */
export interface LLMMessage {
  readonly role: LLMMessageRole;
  readonly content: string;
}

/** 归一化后的结束原因（DeepSeek 的 snake_case 值由 provider 转换）。 */
export type LLMFinishReason =
  | "stop"
  | "length"
  | "content-filter"
  | "tool-calls"
  | "insufficient-system-resource"
  | "aborted"
  | "unknown";

/** 归一化后的 token 用量。字段缺失时整个 usage 为 null。 */
export interface LLMUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly promptCacheHitTokens?: number;
  readonly promptCacheMissTokens?: number;
  readonly reasoningTokens?: number;
}

export type LLMErrorCode =
  | "not-configured"
  | "invalid-api-key"
  | "insufficient-balance"
  | "invalid-request"
  | "rate-limited"
  | "service-unavailable"
  | "network-error"
  | "timeout"
  | "cancelled"
  | "stream-parse-error"
  | "stream-interrupted"
  | "credential-store-error"
  | "empty-response"
  | "invalid-response"
  | "conversation-busy"
  | "access-denied"
  | "conversation-not-found"
  | "conversation-closed"
  | "context-limit"
  | "capacity-exceeded"
  | "unknown-error";

/**
 * 可以安全展示给中文 UI 的错误信息。message 永远是本地中文文案；
 * 不包含响应原文、请求头或 API Key。
 */
export interface LLMErrorInfo {
  readonly code: LLMErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
}

export interface LLMCredentialStatus {
  /** 是否已经有一份保存好的密钥（只判断存在性，不解密）。 */
  readonly configured: boolean;
  /** 当前系统是否提供可用的 safeStorage 加密能力。 */
  readonly encryptionAvailable: boolean;
}

export type LLMCredentialValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: LLMErrorInfo };

export interface LLMConversationLimits {
  /** 单条用户消息允许的最大字符数。 */
  readonly maxMessageChars: number;
  /** 内存中保留、并发送给模型的最大消息条数（不含 system）。 */
  readonly maxHistoryMessages: number;
  /**
   * D1 ConversationService：发送给模型的对话消息字符预算（不含 system prompt）。
   * D2 ConversationManager：组装后全部消息（含可信约束、资料与用户输入）的字符总预算。
   */
  readonly maxContextChars: number;
  /** 请求 DeepSeek 的 max_tokens 上限。 */
  readonly maxOutputTokens: number;
  /** 单次请求的总超时（毫秒），包含流式读取。 */
  readonly timeoutMs: number;
}

export const DEFAULT_LLM_LIMITS: LLMConversationLimits = {
  maxMessageChars: 8_000,
  maxHistoryMessages: 24,
  maxContextChars: 32_000,
  maxOutputTokens: 2_048,
  timeoutMs: 60_000
};

/** 一段已落入内存上下文的对话消息（system prompt 不在其中）。 */
export interface LLMConversationMessage {
  readonly id: string;
  readonly requestId: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly createdAt: number;
}

export interface LLMConversationSnapshot {
  readonly conversationId: string;
  readonly role: LLMConversationRole;
  readonly messages: readonly LLMConversationMessage[];
  readonly activeRequestId: string | null;
}

export interface LLMSendMessageInput {
  readonly role: LLMConversationRole;
  readonly content: string;
}

export interface LLMSendReceipt {
  readonly conversationId: string;
  readonly requestId: string;
  readonly userMessageId: string;
}

interface LLMStreamEventBase {
  readonly conversationId: string;
  readonly requestId: string;
  readonly role: LLMConversationRole;
}

/**
 * 主进程服务向外（将来的窄 IPC / React 面板）发布的流式事件协议。
 * 每个已接受的请求以 started 开始，以 completed / cancelled / error
 * 三者之一结束。reasoning_content 不会出现在任何事件中。
 */
export type LLMStreamEvent =
  | (LLMStreamEventBase & {
      readonly type: "started";
      readonly userMessageId: string;
      readonly createdAt: number;
      readonly model: string;
    })
  | (LLMStreamEventBase & {
      readonly type: "text-delta";
      readonly delta: string;
    })
  | (LLMStreamEventBase & {
      readonly type: "completed";
      readonly messageId: string;
      readonly text: string;
      readonly finishReason: LLMFinishReason;
      readonly usage: LLMUsage | null;
      readonly model: string;
    })
  | (LLMStreamEventBase & {
      readonly type: "cancelled";
      /** 只用于展示被中断的半截回答，不会被写入上下文。 */
      readonly partialText: string;
    })
  | (LLMStreamEventBase & {
      readonly type: "error";
      readonly error: LLMErrorInfo;
      /** 只用于展示失败前的半截回答，不会被写入上下文。 */
      readonly partialText: string;
    });
