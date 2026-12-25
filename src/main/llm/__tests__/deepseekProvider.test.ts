import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMMessage } from "../../../shared/llm";
import {
  DEEPSEEK_BASE_URL,
  DEEPSEEK_CHAT_COMPLETIONS_URL,
  DEEPSEEK_MODELS,
  DEEPSEEK_MODELS_URL,
  DEFAULT_DEEPSEEK_MODEL,
  DeepSeekProvider,
  parseDeepSeekUsage,
  type DeepSeekFetch,
  type DeepSeekProviderOptions
} from "../deepseekProvider";
import { LLMError } from "../errors";
import type { LLMProviderEvent } from "../provider";

const FAKE_KEY = "sk-test-not-a-real-deepseek-key";
const MESSAGES: readonly LLMMessage[] = [{ role: "user", content: "你好" }];
const encoder = new TextEncoder();

interface FetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: Record<string, unknown> | null;
  readonly signal: AbortSignal | undefined;
}

function createFetch(
  handler: (call: FetchCall) => Response | Promise<Response>
): { fetch: DeepSeekFetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl: DeepSeekFetch = async (url, init) => {
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    const call: FetchCall = {
      url,
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body,
      signal: init.signal ?? undefined
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch: fetchImpl, calls };
}

function makeProvider(
  fetchImpl: DeepSeekFetch,
  options: Omit<DeepSeekProviderOptions, "fetch"> = {}
): DeepSeekProvider {
  return new DeepSeekProvider({ ...options, fetch: fetchImpl });
}

async function collect(iterable: AsyncIterable<LLMProviderEvent>): Promise<LLMProviderEvent[]> {
  const events: LLMProviderEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

async function captureError(promise: Promise<unknown>): Promise<LLMError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof LLMError, "应抛出 LLMError");
    return error;
  }
  throw new Error("期望请求失败，但请求成功完成了");
}

function deltaText(events: readonly LLMProviderEvent[]): string {
  let text = "";
  for (const event of events) {
    if (event.type === "text-delta") text += event.delta;
  }
  return text;
}

function completed(events: readonly LLMProviderEvent[]): Extract<LLMProviderEvent, { type: "completed" }> {
  const event = events[events.length - 1];
  assert.ok(event !== undefined && event.type === "completed", "最后一个事件应是 completed");
  return event;
}

function chatChunk(
  delta: Record<string, unknown>,
  finishReason: string | null,
  usage: unknown = null,
  model = "deepseek-flash"
): Record<string, unknown> {
  return {
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 1,
    model,
    choices: [{ index: 0, delta, logprobs: null, finish_reason: finishReason }],
    usage
  };
}

function sseEvent(payload: Record<string, unknown> | string): string {
  const data = typeof payload === "string" ? payload : JSON.stringify(payload);
  return `data: ${data}\n\n`;
}

function responseFromBytes(chunks: readonly Uint8Array[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" }
  });
}

function responseFromText(text: string): Response {
  return responseFromBytes([encoder.encode(text)]);
}

const FULL_USAGE = {
  prompt_tokens: 7,
  completion_tokens: 11,
  total_tokens: 18,
  prompt_tokens_details: { cached_tokens: 0 },
  prompt_cache_hit_tokens: 0,
  prompt_cache_miss_tokens: 7,
  completion_tokens_details: { reasoning_tokens: 4 }
};

function jsonCompletion(content: string | null, extra: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "deepseek-flash",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content, reasoning_content: "不应泄露的推理内容" },
          logprobs: null,
          finish_reason: "stop"
        }
      ],
      usage: FULL_USAGE,
      ...extra
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

function abortError(): Error {
  const error = new Error("aborted");
  error.name = "AbortError";
  return error;
}

test("DeepSeek 官方模型常量与默认值符合当前文档", () => {
  assert.equal(DEEPSEEK_BASE_URL, "https://api.deepseek.com");
  assert.equal(DEEPSEEK_CHAT_COMPLETIONS_URL, "https://api.deepseek.com/chat/completions");
  assert.equal(DEEPSEEK_MODELS_URL, "https://api.deepseek.com/models");
  assert.deepEqual([...DEEPSEEK_MODELS], ["deepseek-flash", "deepseek-v4-pro"]);
  assert.equal(DEFAULT_DEEPSEEK_MODEL, "deepseek-flash");
});

test("非流式请求：构造官方请求、忽略 reasoning_content、解析 usage", async () => {
  const { fetch, calls } = createFetch(() => jsonCompletion("你好！"));
  const provider = makeProvider(fetch);

  const events = await collect(
    provider.chat(
      { messages: MESSAGES, stream: false, maxTokens: 123 },
      { apiKey: FAKE_KEY }
    )
  );

  assert.equal(events.length, 1);
  const done = completed(events);
  assert.equal(done.text, "你好！");
  assert.equal(done.finishReason, "stop");
  assert.equal(done.model, "deepseek-flash");
  assert.deepEqual(done.usage, {
    promptTokens: 7,
    completionTokens: 11,
    totalTokens: 18,
    promptCacheHitTokens: 0,
    promptCacheMissTokens: 7,
    reasoningTokens: 4
  });
  assert.ok(!JSON.stringify(events).includes("不应泄露的推理内容"));

  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.ok(call !== undefined);
  assert.equal(call.url, "https://api.deepseek.com/chat/completions");
  assert.equal(call.method, "POST");
  assert.equal(call.headers.get("authorization"), `Bearer ${FAKE_KEY}`);
  assert.equal(call.headers.get("content-type"), "application/json");
  assert.ok(call.body !== null);
  assert.equal(call.body.model, "deepseek-flash");
  assert.equal(call.body.stream, false);
  assert.equal(call.body.max_tokens, 123);
  assert.deepEqual(call.body.thinking, { type: "disabled" });
  assert.deepEqual(call.body.messages, [{ role: "user", content: "你好" }]);
  assert.equal("stream_options" in call.body, false);
  assert.equal("tools" in call.body, false);
  const bodyText = JSON.stringify(call.body);
  assert.ok(!bodyText.includes(FAKE_KEY), "API Key 绝不能出现在请求体/模型上下文");
});

test("可选官方模型与思考模式选项：只接受官方模型名", async () => {
  const { fetch, calls } = createFetch(() => jsonCompletion("ok"));
  const provider = makeProvider(fetch, { model: "deepseek-v4-pro", thinking: "enabled" });
  await collect(provider.chat({ messages: MESSAGES, stream: false }, { apiKey: FAKE_KEY }));
  assert.equal(calls[0]?.body?.model, "deepseek-v4-pro");
  assert.deepEqual(calls[0]?.body?.thinking, { type: "enabled" });

  assert.throws(
    () => new DeepSeekProvider({ model: "deepseek-chat" as never }),
    RangeError
  );
  assert.throws(
    () => new DeepSeekProvider({ model: "https://evil.example" as never }),
    RangeError
  );
});

test("流式请求构造：stream_options.include_usage、system prompt 与历史顺序都原样发送", async () => {
  const { fetch, calls } = createFetch(() =>
    responseFromText(
      sseEvent(chatChunk({ content: "答" }, null)) +
        sseEvent(chatChunk({}, "stop")) +
        "data: [DONE]\n\n"
    )
  );
  const provider = makeProvider(fetch);
  const messages: readonly LLMMessage[] = [
    { role: "system", content: "系统提示" },
    { role: "user", content: "第一问" },
    { role: "assistant", content: "第一答" },
    { role: "user", content: "第二问" }
  ];
  const events = await collect(provider.chat({ messages }, { apiKey: FAKE_KEY }));
  assert.equal(completed(events).text, "答");
  assert.equal(calls[0]?.body?.stream, true);
  assert.deepEqual(calls[0]?.body?.stream_options, { include_usage: true });
  assert.deepEqual(calls[0]?.body?.messages, messages);
});

test("流式回答：单个数据块包含多个事件、心跳/注释和 data 无空格都正确处理", async () => {
  const payload =
    ": keep-alive\n\n" +
    "\n" +
    `data:${JSON.stringify(chatChunk({ reasoning_content: "先想一想" }, null))}\n\n` +
    sseEvent(chatChunk({ content: "你好" }, null)) +
    ": keep-alive\n\n" +
    sseEvent(chatChunk({ content: "，🌊" }, null)) +
    sseEvent(chatChunk({}, "stop", FULL_USAGE)) +
    "data: [DONE]\n\n" +
    "\n";
  const { fetch } = createFetch(() => responseFromText(payload));
  const provider = makeProvider(fetch);
  const events = await collect(provider.chat({ messages: MESSAGES }, { apiKey: FAKE_KEY }));

  assert.deepEqual(events.map((event) => event.type), ["text-delta", "text-delta", "completed"]);
  assert.equal(deltaText(events), "你好，🌊");
  const done = completed(events);
  assert.equal(done.text, "你好，🌊");
  assert.equal(done.usage?.reasoningTokens, 4);
  assert.ok(!JSON.stringify(events).includes("先想一想"), "reasoning_content 不得进入任何回答事件");
});

test("流式 UTF-8：在每个字节切分点拆包后仍得到相同回答", async () => {
  const payload =
    sseEvent(chatChunk({ reasoning_content: "想一想" }, null)) +
    sseEvent(chatChunk({ content: "你好🌊" }, null)) +
    sseEvent(chatChunk({ content: "。" }, null)) +
    sseEvent(chatChunk({}, "stop", FULL_USAGE)) +
    "data: [DONE]\n\n";
  const bytes = encoder.encode(payload);
  for (let split = 1; split < bytes.length; split += 1) {
    const { fetch } = createFetch(() =>
      responseFromBytes([bytes.slice(0, split), bytes.slice(split)])
    );
    const provider = makeProvider(fetch);
    const events = await collect(provider.chat({ messages: MESSAGES }, { apiKey: FAKE_KEY }));
    assert.equal(deltaText(events), "你好🌊。", `split=${split} 时回答不应损坏`);
    assert.equal(completed(events).usage?.totalTokens, 18);
  }
});

test("流式换行：CRLF/CR 被拆到两个数据块时仍能完成", async () => {
  const crlf =
    `data: ${JSON.stringify(chatChunk({ content: "A" }, null))}\r\n\r\n` +
    `data: ${JSON.stringify(chatChunk({}, "stop"))}\r\n\r\n` +
    "data: [DONE]\r\n\r\n";
  const bytes = encoder.encode(crlf);
  // Split at every CR/LF boundary and at every byte for a small payload.
  for (let split = 1; split < bytes.length; split += 1) {
    const { fetch } = createFetch(() =>
      responseFromBytes([bytes.slice(0, split), bytes.slice(split)])
    );
    const provider = makeProvider(fetch);
    const events = await collect(provider.chat({ messages: MESSAGES }, { apiKey: FAKE_KEY }));
    assert.equal(deltaText(events), "A");
    assert.equal(completed(events).text, "A");
  }

  const crOnly =
    `data: ${JSON.stringify(chatChunk({ content: "B" }, null))}\r\r` +
    `data: ${JSON.stringify(chatChunk({}, "stop"))}\r\r` +
    "data: [DONE]\r\r";
  const { fetch } = createFetch(() => responseFromText(crOnly));
  const events = await collect(
    makeProvider(fetch).chat({ messages: MESSAGES }, { apiKey: FAKE_KEY })
  );
  assert.equal(completed(events).text, "B");
});

test("流式 usage：缺失时为 null；残缺/畸形 usage 不导致崩溃", async () => {
  const noUsage =
    sseEvent(chatChunk({ content: "答" }, null)) +
    sseEvent(chatChunk({}, "stop")) +
    "data: [DONE]\n\n";
  const { fetch } = createFetch(() => responseFromText(noUsage));
  const events = await collect(
    makeProvider(fetch).chat({ messages: MESSAGES }, { apiKey: FAKE_KEY })
  );
  assert.equal(completed(events).usage, null);
  assert.equal(parseDeepSeekUsage(undefined), null);
  assert.equal(parseDeepSeekUsage({ prompt_tokens: 1 }), null);
  assert.deepEqual(parseDeepSeekUsage(FULL_USAGE), {
    promptTokens: 7,
    completionTokens: 11,
    totalTokens: 18,
    promptCacheHitTokens: 0,
    promptCacheMissTokens: 7,
    reasoningTokens: 4
  });
});

test("流式正常结束但无文本：empty-response；只有 reasoning 也不算回答", async () => {
  const payload =
    sseEvent(chatChunk({ reasoning_content: "只有推理" }, null)) +
    sseEvent(chatChunk({ content: "" }, null)) +
    sseEvent(chatChunk({}, "stop")) +
    "data: [DONE]\n\n";
  const { fetch } = createFetch(() => responseFromText(payload));
  const provider = makeProvider(fetch);
  const events: LLMProviderEvent[] = [];
  let caught: unknown;
  try {
    for await (const event of provider.chat({ messages: MESSAGES }, { apiKey: FAKE_KEY })) {
      events.push(event);
    }
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof LLMError);
  assert.equal(caught.code, "empty-response");
  assert.equal(events.length, 0);
  assert.ok(!JSON.stringify(events).includes("只有推理"));

  const { fetch: emptyFetch } = createFetch(() => new Response("", { status: 200 }));
  const emptyProvider = makeProvider(emptyFetch);
  const error = await captureError(
    collect(emptyProvider.chat({ messages: MESSAGES, stream: false }, { apiKey: FAKE_KEY }))
  );
  assert.equal(error.code, "empty-response");
});

test("流式异常：没有 [DONE] 是 stream-interrupted；坏 JSON 是 stream-parse-error", async () => {
  const truncated =
    sseEvent(chatChunk({ content: "半截" }, null)) +
    sseEvent(chatChunk({}, "stop"));
  const { fetch } = createFetch(() => responseFromText(truncated));
  const provider = makeProvider(fetch);
  const seen: LLMProviderEvent[] = [];
  let caught: unknown;
  try {
    for await (const event of provider.chat({ messages: MESSAGES }, { apiKey: FAKE_KEY })) {
      seen.push(event);
    }
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof LLMError);
  assert.equal(caught.code, "stream-interrupted");
  assert.equal(deltaText(seen), "半截");

  const malformed = "data: {not-json}\n\n";
  const { fetch: badFetch } = createFetch(() => responseFromText(malformed));
  const bad = await captureError(
    collect(makeProvider(badFetch).chat({ messages: MESSAGES }, { apiKey: FAKE_KEY }))
  );
  assert.equal(bad.code, "stream-parse-error");

  const abortedFinish =
    sseEvent(chatChunk({ content: "中断前" }, null)) +
    sseEvent(chatChunk({}, "aborted")) +
    "data: [DONE]\n\n";
  const { fetch: abortedFetch } = createFetch(() => responseFromText(abortedFinish));
  const aborted = await captureError(
    collect(makeProvider(abortedFetch).chat({ messages: MESSAGES }, { apiKey: FAKE_KEY }))
  );
  assert.equal(aborted.code, "stream-interrupted");
});

test("非流式坏响应：无效 JSON / 缺失 choices / 非法 finish_reason 都有安全错误", async () => {
  const cases: Array<{ response: Response; code: string }> = [
    {
      response: new Response("{broken", { status: 200 }),
      code: "invalid-response"
    },
    {
      response: new Response(JSON.stringify({ choices: [] }), { status: 200 }),
      code: "invalid-response"
    },
    {
      response: new Response(JSON.stringify({ choices: [{ message: { content: 42 } }] }), {
        status: 200
      }),
      code: "invalid-response"
    },
    {
      response: new Response(
        JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "weird" }] }),
        { status: 200 }
      ),
      code: "none"
    }
  ];
  for (const item of cases) {
    const { fetch } = createFetch(() => item.response);
    const provider = makeProvider(fetch);
    if (item.code === "none") {
      const events = await collect(
        provider.chat({ messages: MESSAGES, stream: false }, { apiKey: FAKE_KEY })
      );
      assert.equal(completed(events).finishReason, "unknown");
    } else {
      const error = await captureError(
        collect(provider.chat({ messages: MESSAGES, stream: false }, { apiKey: FAKE_KEY }))
      );
      assert.equal(error.code, item.code);
    }
  }
});

test("HTTP 错误按状态分类，Retry-After 解析为毫秒，且绝不泄露响应原文或密钥", async () => {
  const cases: Array<{ status: number; code: string; headers?: Record<string, string> }> = [
    { status: 400, code: "invalid-request" },
    { status: 401, code: "invalid-api-key" },
    { status: 402, code: "insufficient-balance" },
    { status: 422, code: "invalid-request" },
    { status: 429, code: "rate-limited", headers: { "retry-after": "3" } },
    { status: 500, code: "service-unavailable" },
    { status: 503, code: "service-unavailable" },
    { status: 504, code: "timeout" }
  ];

  for (const item of cases) {
    const { fetch } = createFetch(
      () =>
        new Response(`upstream error echo ${FAKE_KEY} upstream-detail`, {
          status: item.status,
          ...(item.headers === undefined ? {} : { headers: item.headers })
        })
    );
    const provider = makeProvider(fetch);
    const error = await captureError(
      collect(provider.chat({ messages: MESSAGES, stream: false }, { apiKey: FAKE_KEY }))
    );
    assert.equal(error.code, item.code, `status=${item.status}`);
    assert.equal(error.httpStatus, item.status);
    assert.equal(error.retryable, ["rate-limited", "service-unavailable", "timeout"].includes(item.code));
    const info = JSON.stringify(error.toInfo());
    assert.ok(!info.includes(FAKE_KEY));
    assert.ok(!info.includes("upstream-detail"));
    assert.ok(!info.includes("upstream error echo"));
    if (item.status === 429) assert.equal(error.retryAfterMs, 3_000);
  }
});

test("fetch 网络错误映射 network-error，且不泄露错误原文", async () => {
  const { fetch } = createFetch(() => {
    throw new TypeError(`getaddrinfo failed for ${FAKE_KEY} sk-secret-detail`);
  });
  const error = await captureError(
    collect(makeProvider(fetch).chat({ messages: MESSAGES }, { apiKey: FAKE_KEY }))
  );
  assert.equal(error.code, "network-error");
  assert.equal(error.retryable, true);
  assert.ok(!JSON.stringify(error.toInfo()).includes(FAKE_KEY));
  assert.ok(!JSON.stringify(error.toInfo()).includes("sk-secret-detail"));
});

test("请求超时：内部 AbortController 超时映射 timeout；外部取消映射 cancelled", async () => {
  const { fetch } = createFetch(
    (call) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = call.signal;
        if (signal === undefined) {
          reject(new Error("missing signal"));
          return;
        }
        if (signal.aborted) {
          reject(abortError());
          return;
        }
        signal.addEventListener("abort", () => reject(abortError()), { once: true });
      })
  );
  const timeoutProvider = makeProvider(fetch, { timeoutMs: 25 });
  const timeoutError = await captureError(
    collect(timeoutProvider.chat({ messages: MESSAGES }, { apiKey: FAKE_KEY }))
  );
  assert.equal(timeoutError.code, "timeout");
  assert.equal(timeoutError.retryable, true);

  const { fetch: cancelFetch } = createFetch(
    (call) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = call.signal;
        if (signal === undefined) {
          reject(new Error("missing signal"));
          return;
        }
        signal.addEventListener("abort", () => reject(abortError()), { once: true });
      })
  );
  const controller = new AbortController();
  const provider = makeProvider(cancelFetch, { timeoutMs: 5_000 });
  const pending = collect(
    provider.chat({ messages: MESSAGES, signal: controller.signal }, { apiKey: FAKE_KEY })
  );
  controller.abort();
  const cancelled = await captureError(pending);
  assert.equal(cancelled.code, "cancelled");
  assert.equal(cancelled.retryable, false);
});

test("流式读取过程中超时：已收到的 delta 保留，但不产生 completed，错误为 timeout", async () => {
  let capturedSignal: AbortSignal | undefined;
  const { fetch } = createFetch((call) => {
    capturedSignal = call.signal;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(sseEvent(chatChunk({ content: "先到" }, null)))
        );
        call.signal?.addEventListener(
          "abort",
          () => controller.error(abortError()),
          { once: true }
        );
      }
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" }
    });
  });
  const provider = makeProvider(fetch, { timeoutMs: 30 });
  const events: LLMProviderEvent[] = [];
  let caught: unknown;
  try {
    for await (const event of provider.chat({ messages: MESSAGES }, { apiKey: FAKE_KEY })) {
      events.push(event);
    }
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof LLMError);
  assert.equal(caught.code, "timeout");
  assert.equal(deltaText(events), "先到");
  assert.equal(events.some((event) => event.type === "completed"), false);
  assert.equal(capturedSignal?.aborted, true);
});

test("API Key 验证使用 GET /models；无效 Key 返回 invalid-api-key 且无响应原文", async () => {
  const { fetch, calls } = createFetch(
    () =>
      new Response(JSON.stringify({ object: "list", data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
  );
  const provider = makeProvider(fetch);
  await provider.validateApiKey(FAKE_KEY);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "https://api.deepseek.com/models");
  assert.equal(calls[0]?.method, "GET");
  assert.equal(calls[0]?.headers.get("authorization"), `Bearer ${FAKE_KEY}`);
  assert.equal(calls[0]?.body, null);

  const { fetch: badFetch } = createFetch(
    () =>
      new Response(`bad key ${FAKE_KEY} raw-detail`, {
        status: 401
      })
  );
  const error = await captureError(makeProvider(badFetch).validateApiKey(FAKE_KEY));
  assert.equal(error.code, "invalid-api-key");
  assert.ok(!JSON.stringify(error.toInfo()).includes(FAKE_KEY));
  assert.ok(!JSON.stringify(error.toInfo()).includes("raw-detail"));
});

test("validateApiKey 空字符串直接 invalid-api-key，不发起网络请求", async () => {
  const { fetch, calls } = createFetch(() => new Response("unused"));
  const provider = makeProvider(fetch);
  await assert.rejects(provider.validateApiKey("   "), (error: unknown) => {
    assert.ok(error instanceof LLMError);
    assert.equal(error.code, "invalid-api-key");
    return true;
  });
  assert.equal(calls.length, 0);
});
