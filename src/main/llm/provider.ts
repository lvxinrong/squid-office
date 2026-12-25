import type { LLMFinishReason, LLMMessage, LLMUsage } from "../../shared/llm";

/**
 * 主进程内的最小模型接入接口。V0.0-D1 只有 DeepSeekProvider 实现它。
 * 测试使用实现同一接口的 FakeProvider。
 */
export interface LLMChatRequest {
  readonly messages: readonly LLMMessage[];
  /** 默认 true。 */
  readonly stream?: boolean;
  readonly maxTokens?: number;
  /** 总超时（毫秒），包含建立连接和读取完整响应/流。 */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface LLMCallOptions {
  /** 只在一次调用期间存在，不得复制进事件、日志或上下文。 */
  readonly apiKey: string;
}

export interface LLMValidationOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

/** provider 层事件只暴露最终回答文本，绝不包含 reasoning_content。 */
export type LLMProviderEvent =
  | {
      readonly type: "text-delta";
      readonly delta: string;
    }
  | {
      readonly type: "completed";
      readonly text: string;
      readonly finishReason: LLMFinishReason;
      readonly usage: LLMUsage | null;
      readonly model: string;
    };

export interface LLMProvider {
  readonly id: string;
  /** 当前实例默认使用的模型名。 */
  readonly model: string;
  /**
   * 以异步迭代器产生回答。流式模式先产生若干 text-delta，再产生一个
   * completed；非流式模式直接产生一个 completed。失败、取消、超时抛出
   * LLMError，调用方不会收到任何未分类错误。
   */
  chat(request: LLMChatRequest, options: LLMCallOptions): AsyncIterable<LLMProviderEvent>;
  /** 验证 API Key 是否被 DeepSeek 接受；失败抛出 LLMError。 */
  validateApiKey(apiKey: string, options?: LLMValidationOptions): Promise<void>;
}
