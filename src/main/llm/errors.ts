import type { LLMErrorCode, LLMErrorInfo } from "../../shared/llm";

/** 固定、可安全展示给中文 UI 的文案；不拼接任何上游响应原文。 */
export const LLM_ERROR_MESSAGES: Readonly<Record<LLMErrorCode, string>> = {
  "not-configured": "尚未配置 DeepSeek API Key。",
  "invalid-api-key": "DeepSeek API Key 无效或已失效，请检查后重新配置。",
  "insufficient-balance": "DeepSeek 账户余额不足，请充值后再试。",
  "invalid-request": "请求参数不正确，请检查后重试。",
  "rate-limited": "请求过于频繁，请稍后重试。",
  "service-unavailable": "DeepSeek 服务暂时不可用，请稍后重试。",
  "network-error": "无法连接 DeepSeek 服务，请检查网络后重试。",
  timeout: "DeepSeek 请求超时，请稍后重试。",
  cancelled: "已取消本次回答。",
  "stream-parse-error": "无法解析 DeepSeek 的流式响应。",
  "stream-interrupted": "DeepSeek 响应意外中断，请重试。",
  "credential-store-error": "本地凭据存储不可用或已损坏。",
  "empty-response": "DeepSeek 返回了空响应。",
  "invalid-response": "DeepSeek 返回了无法识别的响应。",
  "conversation-busy": "上一条回答仍在生成中，请稍候或先取消。",
  "access-denied": "无权访问该会话或作用域。",
  "conversation-not-found": "找不到该会话。",
  "conversation-closed": "该会话已关闭。",
  "context-limit": "上下文预算不足，无法完整包含当前输入。",
  "capacity-exceeded": "当前会话或并发请求数量已达上限，请稍后再试。",
  "unknown-error": "发生未知错误，请稍后重试。"
};

const RETRYABLE_CODES: ReadonlySet<LLMErrorCode> = new Set<LLMErrorCode>([
  "rate-limited",
  "service-unavailable",
  "network-error",
  "timeout",
  "stream-interrupted",
  "empty-response",
  "conversation-busy",
  "capacity-exceeded"
]);

export function isRetryableErrorCode(code: LLMErrorCode): boolean {
  return RETRYABLE_CODES.has(code);
}

export interface LLMErrorOptions {
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
}

/**
 * 世界模块之外的统一 LLM 错误类型。`message` 始终是本地安全文案；
 * 调用方绝对不能把上游响应体或请求头作为 message/cause 传进来。
 * 使用 `toInfo()` 获得可以穿越 IPC 的纯数据。
 */
export class LLMError extends Error {
  readonly code: LLMErrorCode;
  readonly retryable: boolean;
  readonly httpStatus: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(
    code: LLMErrorCode,
    message: string = LLM_ERROR_MESSAGES[code],
    options: LLMErrorOptions = {}
  ) {
    super(message);
    this.name = "LLMError";
    this.code = code;
    this.retryable = isRetryableErrorCode(code);
    this.httpStatus = options.httpStatus;
    this.retryAfterMs = options.retryAfterMs;
  }

  toInfo(): LLMErrorInfo {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.httpStatus === undefined ? {} : { httpStatus: this.httpStatus }),
      ...(this.retryAfterMs === undefined ? {} : { retryAfterMs: this.retryAfterMs })
    };
  }
}

/**
 * Map an HTTP status from DeepSeek to a safe LLM error. The response body is
 * intentionally never part of the error object.
 */
export function llmErrorFromHttpStatus(
  status: number,
  retryAfterMs?: number
): LLMError {
  const options: LLMErrorOptions = {
    httpStatus: status,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs })
  };

  if (status === 401 || status === 403) {
    return new LLMError("invalid-api-key", LLM_ERROR_MESSAGES["invalid-api-key"], options);
  }
  if (status === 402) {
    return new LLMError(
      "insufficient-balance",
      LLM_ERROR_MESSAGES["insufficient-balance"],
      options
    );
  }
  if (status === 429) {
    return new LLMError("rate-limited", LLM_ERROR_MESSAGES["rate-limited"], options);
  }
  if (status === 408 || status === 504) {
    return new LLMError("timeout", LLM_ERROR_MESSAGES.timeout, options);
  }
  if (status === 400 || status === 413 || status === 422) {
    return new LLMError(
      "invalid-request",
      LLM_ERROR_MESSAGES["invalid-request"],
      options
    );
  }
  if (status >= 500) {
    return new LLMError(
      "service-unavailable",
      LLM_ERROR_MESSAGES["service-unavailable"],
      options
    );
  }
  if (status >= 400) {
    return new LLMError(
      "invalid-request",
      LLM_ERROR_MESSAGES["invalid-request"],
      options
    );
  }
  return new LLMError(
    "service-unavailable",
    LLM_ERROR_MESSAGES["service-unavailable"],
    options
  );
}

/** Parse a Retry-After header (seconds or HTTP-date) without throwing. */
export function parseRetryAfterMs(
  value: string | null | undefined,
  now: number = Date.now()
): number | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return undefined;
    return Math.round(seconds * 1_000);
  }

  const at = Date.parse(trimmed);
  if (!Number.isFinite(at)) return undefined;
  return Math.max(0, at - now);
}

/** Normalize an unknown thrown value into the safe LLM error type. */
export function toLLMError(error: unknown): LLMError {
  if (error instanceof LLMError) return error;
  if (error instanceof Error && error.name === "AbortError") {
    return new LLMError("cancelled");
  }
  return new LLMError("unknown-error");
}
