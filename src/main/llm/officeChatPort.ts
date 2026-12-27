import type { LLMErrorCode } from "../../shared/llm";
import type {
  ConversationAccess,
  ConversationEvent,
  ConversationSendReceipt,
  ConversationSnapshot
} from "../../shared/llmConversation";
import { LLMError, LLM_ERROR_MESSAGES, isRetryableErrorCode } from "./errors";

/**
 * DS-002 的视图侧最小接口（Office 会话对接约定 v1）。
 * `scope` 明确是 workspace 或 institute；target 只是定位信息，不是授权。
 */
export interface ChatTarget extends ConversationAccess {
  readonly conversationId: string;
}

export interface ChatSendInput {
  /** 同一次用户发送的稳定标识；重试必须复用同一个值。 */
  readonly clientMessageId: string;
  readonly content: string;
}

/** 视图可以返回 Promise；适配层会隔离其拒绝，且不会等待它。 */
export type ChatEventListener = (event: ConversationEvent) => unknown;
export type ChatDisconnectListener = () => unknown;

export interface ChatPort {
  snapshot(target: ChatTarget): Promise<ConversationSnapshot>;
  subscribe(
    target: ChatTarget,
    onEvent: ChatEventListener,
    onDisconnect: ChatDisconnectListener
  ): Promise<() => void>;
  send(target: ChatTarget, input: ChatSendInput): Promise<ConversationSendReceipt>;
  cancel(target: ChatTarget, requestId: string): Promise<void>;
}

/**
 * ChatPort 的错误在共享 LLM 安全错误码之外，补充三类本地/协议语义。
 * 仍然只有安全 code、message 与 retryable；不携带响应原文或堆栈。
 */
export type OfficeChatErrorCode =
  | LLMErrorCode
  | "client-message-conflict"
  | "invalid-client-message-id"
  | "connection-lost"
  | "outcome-unknown"
  | "protocol-error";

export interface OfficeChatErrorInfo {
  readonly code: OfficeChatErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
}

const EXTRA_ERROR_MESSAGES: Readonly<
  Record<
    Exclude<OfficeChatErrorCode, LLMErrorCode>,
    { readonly message: string; readonly retryable: boolean }
  >
> = {
  "client-message-conflict": {
    message: "clientMessageId 已用于另一条消息，请使用新的消息号。",
    retryable: false
  },
  "invalid-client-message-id": {
    message: "clientMessageId 必须为非空字符串，且长度不超过 256 个字符。",
    retryable: false
  },
  "connection-lost": {
    message: "会话连接已断开；请重新连接并同步快照。",
    retryable: true
  },
  "outcome-unknown": {
    message: "发送结果暂时未知；请先重新同步，或用同一 clientMessageId 查证。",
    retryable: false
  },
  "protocol-error": {
    message: "会话服务返回了无法识别的数据。",
    retryable: false
  }
};

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  ...Object.keys(LLM_ERROR_MESSAGES),
  ...Object.keys(EXTRA_ERROR_MESSAGES)
]);

export function isOfficeChatErrorCode(value: unknown): value is OfficeChatErrorCode {
  return typeof value === "string" && KNOWN_ERROR_CODES.has(value);
}

export function isOfficeChatErrorInfo(value: unknown): value is OfficeChatErrorInfo {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as {
    readonly code?: unknown;
    readonly message?: unknown;
    readonly retryable?: unknown;
  };
  return (
    isOfficeChatErrorCode(candidate.code) &&
    typeof candidate.message === "string" &&
    typeof candidate.retryable === "boolean"
  );
}

export function officeChatErrorMessage(code: OfficeChatErrorCode): string {
  if (code in EXTRA_ERROR_MESSAGES) {
    return EXTRA_ERROR_MESSAGES[code as keyof typeof EXTRA_ERROR_MESSAGES].message;
  }
  return LLM_ERROR_MESSAGES[code as LLMErrorCode];
}

export function officeChatErrorRetryable(code: OfficeChatErrorCode): boolean {
  if (code in EXTRA_ERROR_MESSAGES) {
    return EXTRA_ERROR_MESSAGES[code as keyof typeof EXTRA_ERROR_MESSAGES].retryable;
  }
  return isRetryableErrorCode(code as LLMErrorCode);
}

/** Safe, serializable error for every ChatPort surface (local and remote). */
export class OfficeChatError extends Error {
  readonly code: OfficeChatErrorCode;
  readonly retryable: boolean;
  readonly httpStatus: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(info: OfficeChatErrorInfo) {
    super(info.message);
    this.name = "OfficeChatError";
    this.code = info.code;
    this.retryable = info.retryable;
    this.httpStatus = info.httpStatus;
    this.retryAfterMs = info.retryAfterMs;
  }

  toInfo(): OfficeChatErrorInfo {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.httpStatus === undefined ? {} : { httpStatus: this.httpStatus }),
      ...(this.retryAfterMs === undefined ? {} : { retryAfterMs: this.retryAfterMs })
    };
  }
}

export function officeChatError(
  code: OfficeChatErrorCode,
  message: string = officeChatErrorMessage(code)
): OfficeChatError {
  return new OfficeChatError({
    code,
    message,
    retryable: officeChatErrorRetryable(code)
  });
}

export function officeChatErrorFromLLMError(error: LLMError): OfficeChatError {
  return new OfficeChatError(error.toInfo());
}

/** Normalize any thrown provider/manager/application value to a safe ChatPort error. */
export function toOfficeChatError(error: unknown): OfficeChatError {
  if (error instanceof OfficeChatError) return error;
  if (error instanceof LLMError) return officeChatErrorFromLLMError(error);
  return officeChatError("unknown-error");
}

/**
 * Listeners are isolated: a synchronous throw is caught, and a thenable return
 * is observed with a rejection handler without awaiting it. Only error.name is
 * logged; no message, event content, or stack details leave this boundary.
 */
export function observeChatCallback(result: unknown): void {
  if (result === null || (typeof result !== "object" && typeof result !== "function")) {
    return;
  }
  try {
    if (typeof (result as { readonly then?: unknown }).then !== "function") return;
    void Promise.resolve(result).catch((error: unknown) => {
      reportChatCallbackFailure(error);
    });
  } catch (error) {
    reportChatCallbackFailure(error);
  }
}

/** Invoke a view callback with both sync-throw and thenable-rejection isolation. */
export function invokeChatCallback<T extends readonly unknown[]>(
  callback: (...args: T) => unknown,
  ...args: T
): void {
  let result: unknown;
  try {
    result = callback(...args);
  } catch (error) {
    reportChatCallbackFailure(error);
    return;
  }
  observeChatCallback(result);
}

export function reportChatCallbackFailure(error: unknown): void {
  try {
    console.error("Office ChatPort 监听器异常", error instanceof Error ? error.name : "unknown");
  } catch {
    // Diagnostics must never disturb delivery.
  }
}
