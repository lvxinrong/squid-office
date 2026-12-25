import type { LLMFinishReason, LLMUsage } from "../../shared/llm";
import { LLMError, llmErrorFromHttpStatus, parseRetryAfterMs } from "./errors";
import type {
  LLMCallOptions,
  LLMChatRequest,
  LLMProvider,
  LLMProviderEvent,
  LLMValidationOptions
} from "./provider";

/** 官方 DeepSeek API 的固定地址；没有自定义 Base URL 的入口。 */
export const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEEPSEEK_CHAT_COMPLETIONS_URL = `${DEEPSEEK_BASE_URL}/chat/completions`;
export const DEEPSEEK_MODELS_URL = `${DEEPSEEK_BASE_URL}/models`;

/** 官方文档当前的模型枚举（2026-12-26 核对）。 */
export const DEEPSEEK_MODELS = ["deepseek-flash", "deepseek-v4-pro"] as const;
export type DeepSeekModelId = (typeof DEEPSEEK_MODELS)[number];
export const DEFAULT_DEEPSEEK_MODEL: DeepSeekModelId = "deepseek-flash";
export const DEFAULT_DEEPSEEK_TIMEOUT_MS = 60_000;
export const DEFAULT_DEEPSEEK_MAX_TOKENS = 2_048;

export type DeepSeekThinkingMode = "disabled" | "enabled";

export type DeepSeekFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface DeepSeekProviderOptions {
  readonly model?: DeepSeekModelId;
  readonly maxTokens?: number;
  readonly timeoutMs?: number;
  /**
   * 默认 disabled：V0.0-D1 只需文本对话，避免推理延迟与推理 token 成本。
   * 即使服务端仍返回 reasoning_content，本 provider 也只会忽略它。
   */
  readonly thinking?: DeepSeekThinkingMode;
  /** 仅用于测试注入；生产使用 Node.js 原生 fetch。 */
  readonly fetch?: DeepSeekFetch;
}

interface RequestScope {
  readonly signal: AbortSignal;
  readonly timedOut: () => boolean;
  readonly dispose: () => void;
}

function createRequestScope(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number
): RequestScope {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const abortFromExternal = (): void => controller.abort();
  if (externalSignal !== undefined) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", abortFromExternal, { once: true });
    }
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      externalSignal?.removeEventListener("abort", abortFromExternal);
    }
  };
}

function abortFailure(scope: RequestScope): LLMError | null {
  if (!scope.signal.aborted) return null;
  return new LLMError(scope.timedOut() ? "timeout" : "cancelled");
}

/** Failures while establishing the HTTP exchange (or reading a non-stream body). */
function mapFetchFailure(error: unknown, scope: RequestScope): LLMError {
  if (error instanceof LLMError) return error;
  const aborted = abortFailure(scope);
  if (aborted !== null) return aborted;
  if (error instanceof Error && error.name === "AbortError") {
    return new LLMError("cancelled");
  }
  return new LLMError("network-error");
}

/** Failures while reading an already-started SSE response. */
function mapStreamReadFailure(error: unknown, scope: RequestScope): LLMError {
  if (error instanceof LLMError) return error;
  const aborted = abortFailure(scope);
  if (aborted !== null) return aborted;
  if (error instanceof Error && error.name === "AbortError") {
    return new LLMError("cancelled");
  }
  return new LLMError("stream-interrupted");
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

const FINISH_REASONS: Readonly<Record<string, LLMFinishReason>> = {
  stop: "stop",
  length: "length",
  content_filter: "content-filter",
  tool_calls: "tool-calls",
  insufficient_system_resource: "insufficient-system-resource",
  aborted: "aborted"
};

function mapFinishReason(value: unknown): LLMFinishReason | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new LLMError("stream-parse-error");
  }
  return FINISH_REASONS[value] ?? "unknown";
}

/** Normalize official snake_case usage; malformed/missing usage becomes null. */
export function parseDeepSeekUsage(value: unknown): LLMUsage | null {
  if (!isRecord(value)) return null;
  const { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens } =
    value;
  if (
    !isNonNegativeInteger(promptTokens) ||
    !isNonNegativeInteger(completionTokens) ||
    !isNonNegativeInteger(totalTokens)
  ) {
    return null;
  }

  let promptCacheHitTokens: number | undefined;
  let promptCacheMissTokens: number | undefined;
  let reasoningTokens: number | undefined;

  if (isNonNegativeInteger(value.prompt_cache_hit_tokens)) {
    promptCacheHitTokens = value.prompt_cache_hit_tokens;
  } else if (
    isRecord(value.prompt_tokens_details) &&
    isNonNegativeInteger(value.prompt_tokens_details.cached_tokens)
  ) {
    promptCacheHitTokens = value.prompt_tokens_details.cached_tokens;
  }
  if (isNonNegativeInteger(value.prompt_cache_miss_tokens)) {
    promptCacheMissTokens = value.prompt_cache_miss_tokens;
  }
  if (
    isRecord(value.completion_tokens_details) &&
    isNonNegativeInteger(value.completion_tokens_details.reasoning_tokens)
  ) {
    reasoningTokens = value.completion_tokens_details.reasoning_tokens;
  }

  return {
    promptTokens,
    completionTokens,
    totalTokens,
    ...(promptCacheHitTokens === undefined ? {} : { promptCacheHitTokens }),
    ...(promptCacheMissTokens === undefined ? {} : { promptCacheMissTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens })
  };
}

/**
 * A small incremental SSE decoder:
 * - TextDecoder's stream mode reconstructs UTF-8 split mid-character;
 * - lines may end with LF, CRLF or CR and can cross chunk boundaries;
 * - comments (": keep-alive") and unknown fields are ignored;
 * - multiple data lines for one event are joined with "\n";
 * - a blank line dispatches the event; [DONE] ends the stream.
 */
class SseDecoder {
  #buffer = "";
  #dataLines: string[] = [];
  done = false;

  push(text: string, onData: (data: string) => void): void {
    if (this.done) return;
    this.#buffer += text;
    this.#drain(onData);
    if (this.done) this.#buffer = "";
  }

  finish(onData: (data: string) => void): void {
    if (this.done) return;
    if (this.#buffer.length > 0) {
      const line = this.#buffer;
      this.#buffer = "";
      this.#processLine(line, onData);
    }
    if (!this.done) this.#dispatch(onData);
  }

  #drain(onData: (data: string) => void): void {
    let index = 0;
    while (!this.done && index < this.#buffer.length) {
      let lineEnd = -1;
      let next = index;
      for (let i = index; i < this.#buffer.length; i += 1) {
        const char = this.#buffer[i];
        if (char === "\n") {
          lineEnd = i;
          next = i + 1;
          break;
        }
        if (char === "\r") {
          if (i + 1 >= this.#buffer.length) {
            lineEnd = -2; // wait for a possible following LF
            break;
          }
          lineEnd = i;
          next = this.#buffer[i + 1] === "\n" ? i + 2 : i + 1;
          break;
        }
      }
      if (lineEnd < 0) break;
      const line = this.#buffer.slice(index, lineEnd);
      index = next;
      this.#processLine(line, onData);
    }
    this.#buffer = this.#buffer.slice(index);
  }

  #processLine(line: string, onData: (data: string) => void): void {
    if (line.length === 0) {
      this.#dispatch(onData);
      return;
    }
    if (line.startsWith(":")) return; // heartbeat / comment

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") this.#dataLines.push(value);
    // event/id/retry 及未知字段按 SSE 规范忽略。
  }

  #dispatch(onData: (data: string) => void): void {
    if (this.#dataLines.length === 0) return;
    const data = this.#dataLines.join("\n");
    this.#dataLines = [];
    if (data.trim() === "[DONE]") {
      this.done = true;
      return;
    }
    if (data.length === 0) return;
    onData(data);
  }
}

function assertUsableFinishReason(finishReason: LLMFinishReason | null): LLMFinishReason {
  if (finishReason === "aborted" || finishReason === "insufficient-system-resource") {
    throw new LLMError("stream-interrupted");
  }
  if (finishReason === "tool-calls") {
    throw new LLMError("invalid-response", "当前版本仅支持文本回答。");
  }
  return finishReason ?? "unknown";
}

/**
 * DeepSeek 官方 HTTPS API provider。只有 DeepSeekProvider 实现 LLMProvider。
 */
export class DeepSeekProvider implements LLMProvider {
  readonly id = "deepseek";
  readonly #model: DeepSeekModelId;
  readonly #maxTokens: number;
  readonly #timeoutMs: number;
  readonly #thinking: DeepSeekThinkingMode;
  readonly #fetch: DeepSeekFetch;

  constructor(options: DeepSeekProviderOptions = {}) {
    const model = options.model ?? DEFAULT_DEEPSEEK_MODEL;
    if (!(DEEPSEEK_MODELS as readonly string[]).includes(model)) {
      throw new RangeError("仅支持 DeepSeek 官方模型 deepseek-flash / deepseek-v4-pro。");
    }
    const thinking = options.thinking ?? "disabled";
    if (thinking !== "enabled" && thinking !== "disabled") {
      throw new RangeError("thinking 只能是 enabled 或 disabled。");
    }
    this.#model = model;
    this.#maxTokens = positiveOr(options.maxTokens, DEFAULT_DEEPSEEK_MAX_TOKENS);
    this.#timeoutMs = positiveOr(options.timeoutMs, DEFAULT_DEEPSEEK_TIMEOUT_MS);
    this.#thinking = thinking;
    this.#fetch =
      options.fetch ??
      ((url, init) => globalThis.fetch(url, init));
  }

  get model(): string {
    return this.#model;
  }

  async *chat(
    request: LLMChatRequest,
    options: LLMCallOptions
  ): AsyncIterable<LLMProviderEvent> {
    if (request.messages.length === 0) {
      throw new LLMError("invalid-request", "对话消息不能为空。");
    }
    for (const message of request.messages) {
      if (typeof message.content !== "string") {
        throw new LLMError("invalid-request", "消息格式不正确。");
      }
    }

    const stream = request.stream ?? true;
    const scope = createRequestScope(
      request.signal,
      positiveOr(request.timeoutMs, this.#timeoutMs)
    );

    try {
      const payload: Record<string, unknown> = {
        model: this.#model,
        messages: request.messages.map((message) => ({
          role: message.role,
          content: message.content
        })),
        stream,
        max_tokens: positiveOr(request.maxTokens, this.#maxTokens),
        thinking: { type: this.#thinking }
      };
      if (stream) payload.stream_options = { include_usage: true };

      let response: Response;
      try {
        response = await this.#fetch(DEEPSEEK_CHAT_COMPLETIONS_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: stream ? "text/event-stream" : "application/json",
            Authorization: `Bearer ${options.apiKey}`
          },
          body: JSON.stringify(payload),
          signal: scope.signal
        });
      } catch (error) {
        throw mapFetchFailure(error, scope);
      }

      if (!response.ok) throw await this.#httpFailure(response);
      const cancelledBeforeBody = abortFailure(scope);
      if (cancelledBeforeBody !== null) throw cancelledBeforeBody;

      if (stream) {
        yield* this.#streamResponse(response, scope);
      } else {
        yield await this.#jsonResponse(response, scope);
      }
    } finally {
      scope.dispose();
    }
  }

  async validateApiKey(
    apiKey: string,
    options: LLMValidationOptions = {}
  ): Promise<void> {
    if (apiKey.trim().length === 0) throw new LLMError("invalid-api-key");
    const scope = createRequestScope(
      options.signal,
      positiveOr(options.timeoutMs, this.#timeoutMs)
    );
    try {
      let response: Response;
      try {
        response = await this.#fetch(DEEPSEEK_MODELS_URL, {
          method: "GET",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${apiKey}`
          },
          signal: scope.signal
        });
      } catch (error) {
        throw mapFetchFailure(error, scope);
      }
      if (!response.ok) throw await this.#httpFailure(response);
      const cancelledAfterResponse = abortFailure(scope);
      if (cancelledAfterResponse !== null) throw cancelledAfterResponse;
      try {
        await response.body?.cancel();
      } catch {
        // The 200 status is enough to validate a key; body contents are unused.
      }
    } finally {
      scope.dispose();
    }
  }

  async #httpFailure(response: Response): Promise<LLMError> {
    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    try {
      await response.body?.cancel();
    } catch {
      // Never read/log the upstream body: it can echo request data.
    }
    return llmErrorFromHttpStatus(response.status, retryAfterMs);
  }

  async #jsonResponse(
    response: Response,
    scope: RequestScope
  ): Promise<LLMProviderEvent> {
    let raw: string;
    try {
      raw = await response.text();
    } catch (error) {
      throw mapFetchFailure(error, scope);
    }
    if (raw.trim().length === 0) throw new LLMError("empty-response");

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new LLMError("invalid-response");
    }
    if (!isRecord(parsed)) throw new LLMError("invalid-response");

    const choices = parsed.choices;
    if (!Array.isArray(choices) || choices.length === 0) {
      throw new LLMError("invalid-response");
    }
    const choice = choices[0];
    if (!isRecord(choice) || !isRecord(choice.message)) {
      throw new LLMError("invalid-response");
    }

    // reasoning_content is deliberately ignored: only message.content is text.
    const content = choice.message.content;
    if (content === null) throw new LLMError("empty-response");
    if (typeof content !== "string") throw new LLMError("invalid-response");
    if (content.trim().length === 0) throw new LLMError("empty-response");

    const finishReason = assertUsableFinishReason(mapFinishReason(choice.finish_reason));
    const usage = parseDeepSeekUsage(parsed.usage);
    const model = typeof parsed.model === "string" ? parsed.model : this.#model;
    return { type: "completed", text: content, finishReason, usage, model };
  }

  async *#streamResponse(
    response: Response,
    scope: RequestScope
  ): AsyncGenerator<LLMProviderEvent> {
    const body = response.body;
    if (body === null) throw new LLMError("empty-response");

    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8");
    const sse = new SseDecoder();
    let text = "";
    let finishReason: LLMFinishReason | null = null;
    let usage: LLMUsage | null = null;
    let model: string = this.#model;
    let sawDataEvent = false;
    let pendingDeltas: string[] = [];

    const handleData = (data: string): void => {
      sawDataEvent = true;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        throw new LLMError("stream-parse-error");
      }
      if (!isRecord(parsed)) throw new LLMError("stream-parse-error");

      if (typeof parsed.model === "string") model = parsed.model;
      if (parsed.usage !== undefined && parsed.usage !== null) {
        const parsedUsage = parseDeepSeekUsage(parsed.usage);
        if (parsedUsage !== null) usage = parsedUsage;
      }

      const choices = parsed.choices;
      if (choices === undefined) return;
      if (!Array.isArray(choices)) throw new LLMError("stream-parse-error");
      const choice = choices[0];
      if (choice === undefined) return;
      if (!isRecord(choice)) throw new LLMError("stream-parse-error");

      const delta = choice.delta;
      if (delta !== undefined) {
        if (!isRecord(delta)) throw new LLMError("stream-parse-error");
        // Separate handling: reasoning_content is read past, never emitted.
        if (typeof delta.content === "string" && delta.content.length > 0) {
          text += delta.content;
          pendingDeltas.push(delta.content);
        } else if (delta.content !== null && delta.content !== undefined && typeof delta.content !== "string") {
          throw new LLMError("stream-parse-error");
        }
      }

      if (choice.finish_reason !== undefined) {
        const mapped = mapFinishReason(choice.finish_reason);
        if (mapped !== null) finishReason = mapped;
      }
    };

    try {
      for (;;) {
        let result: Awaited<ReturnType<typeof reader.read>>;
        try {
          result = await reader.read();
        } catch (error) {
          throw mapStreamReadFailure(error, scope);
        }
        const abortedWhileReading = abortFailure(scope);
        if (abortedWhileReading !== null) throw abortedWhileReading;
        if (result.done) break;
        if (result.value !== undefined) {
          sse.push(decoder.decode(result.value, { stream: true }), handleData);
        }
        if (pendingDeltas.length > 0) {
          const deltas = pendingDeltas;
          pendingDeltas = [];
          for (const delta of deltas) yield { type: "text-delta", delta };
        }
        if (sse.done) break;
      }

      if (!sse.done) {
        const aborted = abortFailure(scope);
        if (aborted !== null) throw aborted;

        sse.push(decoder.decode(), handleData);
        sse.finish(handleData);
        if (pendingDeltas.length > 0) {
          const deltas = pendingDeltas;
          pendingDeltas = [];
          for (const delta of deltas) yield { type: "text-delta", delta };
        }
      }

      if (!sse.done) {
        if (!sawDataEvent && text.length === 0) {
          throw new LLMError("empty-response");
        }
        throw new LLMError("stream-interrupted");
      }

      const usableFinishReason = assertUsableFinishReason(finishReason);
      if (text.trim().length === 0) throw new LLMError("empty-response");
      yield {
        type: "completed",
        text,
        finishReason: usableFinishReason,
        usage,
        model
      };
    } finally {
      try {
        await reader.cancel();
      } catch {
        // ignore cancellation errors while disposing the stream
      }
      reader.releaseLock();
    }
  }
}
