import type {
  LLMCredentialStatus,
  LLMCredentialValidation,
  LLMFinishReason,
  LLMUsage
} from "../../../shared/llm";
import type { CredentialStore } from "../credentialStore";
import { LLMError, toLLMError } from "../errors";
import type {
  LLMCallOptions,
  LLMChatRequest,
  LLMProvider,
  LLMProviderEvent,
  LLMValidationOptions
} from "../provider";

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** Let queued microtasks and one macrotask turn settle. */
export async function settle(turns = 3): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

export async function waitUntil(
  condition: () => boolean,
  label: string,
  timeoutMs = 2_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`等待超时：${label}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

/** A credentialStore for service tests: never represents a real safeStorage. */
export class MemoryCredentialStore implements CredentialStore {
  apiKey: string | null;
  encryptionAvailable = true;
  withApiKeyError: LLMError | null = null;
  withApiKeyCalls = 0;

  constructor(apiKey: string | null = "sk-test-memory-not-a-real-key") {
    this.apiKey = apiKey;
  }

  async getStatus(): Promise<LLMCredentialStatus> {
    return {
      configured: this.apiKey !== null,
      encryptionAvailable: this.encryptionAvailable
    };
  }

  async isConfigured(): Promise<boolean> {
    return this.apiKey !== null;
  }

  async saveApiKey(apiKey: string): Promise<void> {
    this.apiKey = apiKey;
  }

  async deleteApiKey(): Promise<void> {
    this.apiKey = null;
  }

  async withApiKey<T>(consumer: (apiKey: string) => Promise<T>): Promise<T> {
    this.withApiKeyCalls += 1;
    if (this.withApiKeyError !== null) throw this.withApiKeyError;
    if (this.apiKey === null) throw new LLMError("not-configured");
    return consumer(this.apiKey);
  }

  async validate(
    validator: (apiKey: string) => Promise<void>
  ): Promise<LLMCredentialValidation> {
    try {
      await this.withApiKey(validator);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: toLLMError(error).toInfo() };
    }
  }
}

export type FakeScript = (
  request: LLMChatRequest,
  options: LLMCallOptions
) => AsyncIterable<LLMProviderEvent>;

export interface CompletionOverrides {
  readonly finishReason?: LLMFinishReason;
  readonly usage?: LLMUsage | null;
  readonly model?: string;
}

export interface ProviderCall {
  readonly request: LLMChatRequest;
  readonly apiKey: string;
}

/**
 * Fully deterministic provider for ConversationService tests. Each
 * sendMessage consumes the next scripted async iterable.
 */
export class FakeProvider implements LLMProvider {
  readonly id = "fake";
  readonly model = "deepseek-flash";
  readonly requests: ProviderCall[] = [];
  readonly validateCalls: Array<{ readonly apiKey: string; readonly timeoutMs?: number }> = [];
  validateFailure: unknown = null;
  #scripts: FakeScript[] = [];

  enqueue(...scripts: FakeScript[]): this {
    this.#scripts.push(...scripts);
    return this;
  }

  chat(request: LLMChatRequest, options: LLMCallOptions): AsyncIterable<LLMProviderEvent> {
    this.requests.push({ request, apiKey: options.apiKey });
    const script = this.#scripts.shift();
    if (script === undefined) {
      throw new LLMError("unknown-error", "FakeProvider 没有剩余脚本。");
    }
    return script(request, options);
  }

  async validateApiKey(
    apiKey: string,
    options: LLMValidationOptions = {}
  ): Promise<void> {
    this.validateCalls.push({
      apiKey,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs })
    });
    if (this.validateFailure !== null) throw this.validateFailure;
  }
}

function completion(
  text: string,
  overrides: CompletionOverrides
): LLMProviderEvent {
  return {
    type: "completed",
    text,
    finishReason: overrides.finishReason ?? "stop",
    usage: overrides.usage ?? null,
    model: overrides.model ?? "deepseek-flash"
  };
}

/** Streaming script: yields text deltas and then one matching completed event. */
export function streamScript(
  deltas: readonly string[],
  overrides: CompletionOverrides = {}
): FakeScript {
  return async function* script() {
    for (const delta of deltas) {
      yield { type: "text-delta", delta };
    }
    yield completion(deltas.join(""), overrides);
  };
}

/** Non-stream-like script: only one completed event. */
export function completeScript(
  text: string,
  overrides: CompletionOverrides = {}
): FakeScript {
  return async function* script() {
    yield completion(text, overrides);
  };
}

/** Streaming script whose first reply is gated; useful for cancel/late tests. */
export function gatedScript(
  firstDelta: string,
  gate: Deferred<void>,
  lateDeltas: readonly string[],
  overrides: CompletionOverrides = {}
): FakeScript {
  return async function* script() {
    yield { type: "text-delta", delta: firstDelta };
    await gate.promise;
    for (const delta of lateDeltas) {
      yield { type: "text-delta", delta };
    }
    yield completion([firstDelta, ...lateDeltas].join(""), overrides);
  };
}
