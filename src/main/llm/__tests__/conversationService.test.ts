import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  LLMConversationLimits,
  LLMConversationRole,
  LLMStreamEvent,
  LLMUsage
} from "../../../shared/llm";
import { ConversationService } from "../conversationService";
import { LLMError } from "../errors";
import {
  FakeProvider,
  MemoryCredentialStore,
  completeScript,
  deferred,
  gatedScript,
  settle,
  streamScript,
  waitUntil
} from "./fakes";

const KEY = "sk-test-conversation-secret-key";
const ROLE: LLMConversationRole = "assistant";
const USAGE: LLMUsage = { promptTokens: 3, completionTokens: 4, totalTokens: 7 };

interface HarnessOptions {
  readonly systemPrompt?: string;
  readonly limits?: Partial<LLMConversationLimits>;
  readonly stream?: boolean;
}

interface Harness {
  readonly provider: FakeProvider;
  readonly credentials: MemoryCredentialStore;
  readonly service: ConversationService;
  readonly events: LLMStreamEvent[];
  readonly unsubscribe: () => void;
}

function createHarness(options: HarnessOptions = {}): Harness {
  const provider = new FakeProvider();
  const credentials = new MemoryCredentialStore(KEY);
  const service = new ConversationService({
    provider,
    credentialStore: credentials,
    ...(options.systemPrompt === undefined ? {} : { systemPrompt: options.systemPrompt }),
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.stream === undefined ? {} : { stream: options.stream })
  });
  const events: LLMStreamEvent[] = [];
  const unsubscribe = service.subscribe((event) => events.push(event));
  return { provider, credentials, service, events, unsubscribe };
}

async function terminalOf(
  events: readonly LLMStreamEvent[],
  requestId: string
): Promise<Extract<LLMStreamEvent, { type: "completed" | "cancelled" | "error" }>> {
  await waitUntil(
    () =>
      events.some(
        (event) =>
          event.requestId === requestId &&
          (event.type === "completed" || event.type === "cancelled" || event.type === "error")
      ),
    `请求 ${requestId} 的终止事件`
  );
  const event = [...events]
    .reverse()
    .find(
      (candidate) =>
        candidate.requestId === requestId &&
        (candidate.type === "completed" ||
          candidate.type === "cancelled" ||
          candidate.type === "error")
    );
  if (
    event === undefined ||
    (event.type !== "completed" && event.type !== "cancelled" && event.type !== "error")
  ) {
    throw new Error("找不到终止事件");
  }
  return event;
}

test("ConversationService：流式成功、事件顺序、快照与系统提示、多轮上下文", async () => {
  const { provider, credentials, service, events } = createHarness({
    systemPrompt: "系统提示"
  });
  const initial = service.getConversation(ROLE);
  assert.equal(initial.role, ROLE);
  assert.deepEqual(initial.messages, []);
  assert.equal(initial.activeRequestId, null);
  assert.ok(initial.conversationId.length > 0);

  provider.enqueue(
    streamScript(["你", "好"], { finishReason: "stop", usage: USAGE, model: "deepseek-flash" })
  );
  const receipt = service.sendMessage({ role: ROLE, content: "  你好  " });

  assert.equal(events.length, 1);
  const started = events[0];
  if (started?.type !== "started") throw new Error("第一个事件应为 started");
  assert.equal(started.requestId, receipt.requestId);
  assert.equal(started.conversationId, receipt.conversationId);
  assert.equal(started.userMessageId, receipt.userMessageId);
  assert.equal(started.role, ROLE);
  assert.equal(started.model, "deepseek-flash");
  assert.equal(typeof started.createdAt, "number");
  assert.notEqual(receipt.requestId, receipt.conversationId);
  assert.notEqual(receipt.requestId, receipt.userMessageId);

  const during = service.getConversation(ROLE);
  assert.equal(during.activeRequestId, receipt.requestId);
  assert.equal(during.conversationId, receipt.conversationId);
  assert.equal(during.messages.length, 1);
  assert.equal(during.messages[0]?.role, "user");
  assert.equal(during.messages[0]?.content, "你好");

  const terminal = await terminalOf(events, receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应收到 completed 事件");
  assert.equal(terminal.text, "你好");
  assert.equal(terminal.finishReason, "stop");
  assert.equal(terminal.model, "deepseek-flash");
  assert.deepEqual(terminal.usage, USAGE);

  const deltas: string[] = [];
  for (const event of events) {
    if (event.type === "text-delta") deltas.push(event.delta);
  }
  assert.deepEqual(deltas, ["你", "好"]);
  assert.deepEqual(
    events.map((event) => event.type),
    ["started", "text-delta", "text-delta", "completed"]
  );

  const final = service.getConversation(ROLE);
  assert.equal(final.activeRequestId, null);
  assert.deepEqual(
    final.messages.map((message) => `${message.role}:${message.content}`),
    ["user:你好", "assistant:你好"]
  );
  assert.equal(final.messages[1]?.id, terminal.messageId);
  assert.equal(final.messages[1]?.requestId, receipt.requestId);

  assert.equal(provider.requests.length, 1);
  const call = provider.requests[0];
  assert.ok(call !== undefined);
  assert.equal(call.apiKey, KEY);
  assert.deepEqual(call.request.messages, [
    { role: "system", content: "系统提示" },
    { role: "user", content: "你好" }
  ]);
  assert.equal(call.request.stream, true);
  assert.equal(call.request.maxTokens, 2_048);
  assert.equal(call.request.timeoutMs, 60_000);
  assert.equal(call.request.signal?.aborted, false);
  assert.ok(!JSON.stringify(call.request.messages).includes(KEY));
  assert.ok(!JSON.stringify(events).includes(KEY));
  assert.ok(!JSON.stringify(final).includes(KEY));
  assert.ok(credentials.withApiKeyCalls >= 1);
});

test("ConversationService：多轮上下文按角色隔离，conversationId/requestId 独立", async () => {
  const { provider, service, events } = createHarness({ systemPrompt: "S" });
  provider.enqueue(streamScript(["A1"]), streamScript(["A2"]), streamScript(["R1"]));

  const first = service.sendMessage({ role: "assistant", content: "U1" });
  await terminalOf(events, first.requestId);
  const second = service.sendMessage({ role: "assistant", content: "U2" });
  await terminalOf(events, second.requestId);
  const research = service.sendMessage({ role: "researcher", content: "RU1" });
  await terminalOf(events, research.requestId);

  assert.equal(first.conversationId, second.conversationId);
  assert.notEqual(first.requestId, second.requestId);
  assert.notEqual(first.conversationId, research.conversationId);
  assert.notEqual(research.requestId, first.requestId);

  assert.deepEqual(provider.requests[0]?.request.messages, [
    { role: "system", content: "S" },
    { role: "user", content: "U1" }
  ]);
  assert.deepEqual(provider.requests[1]?.request.messages, [
    { role: "system", content: "S" },
    { role: "user", content: "U1" },
    { role: "assistant", content: "A1" },
    { role: "user", content: "U2" }
  ]);
  assert.deepEqual(provider.requests[2]?.request.messages, [
    { role: "system", content: "S" },
    { role: "user", content: "RU1" }
  ]);

  assert.deepEqual(
    service.getConversation("assistant").messages.map((message) => `${message.role}:${message.content}`),
    ["user:U1", "assistant:A1", "user:U2", "assistant:A2"]
  );
  assert.deepEqual(
    service.getConversation("researcher").messages.map((message) => `${message.role}:${message.content}`),
    ["user:RU1", "assistant:R1"]
  );
  assert.equal(service.getConversation("reviewer").messages.length, 0);
});

test("ConversationService：同一角色活动期间重复提交抛出 conversation-busy，完成后恢复", async () => {
  const { provider, service, events } = createHarness();
  const gate = deferred<void>();
  provider.enqueue(gatedScript("第一段", gate, ["第二段"]));

  const receipt = service.sendMessage({ role: ROLE, content: "Q" });
  await waitUntil(
    () => events.some((event) => event.type === "text-delta" && event.requestId === receipt.requestId),
    "首段 delta"
  );

  let busy: unknown;
  try {
    service.sendMessage({ role: ROLE, content: "重复" });
  } catch (error) {
    busy = error;
  }
  assert.ok(busy instanceof LLMError);
  assert.equal(busy.code, "conversation-busy");
  assert.equal(provider.requests.length, 1);
  assert.equal(events.filter((event) => event.type === "started").length, 1);

  gate.resolve();
  const terminal = await terminalOf(events, receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应完成");
  assert.equal(terminal.text, "第一段第二段");
  assert.equal(service.getConversation(ROLE).activeRequestId, null);
  assert.deepEqual(
    service.getConversation(ROLE).messages.map((message) => message.role),
    ["user", "assistant"]
  );
});

test("ConversationService：取消后立即释放会话；半截回答不进入上下文；迟到响应被忽略", async () => {
  const { provider, service, events } = createHarness();
  const gate = deferred<void>();
  provider.enqueue(gatedScript("旧半截", gate, ["旧迟到"]), streamScript(["新回答"]));

  const oldReceipt = service.sendMessage({ role: ROLE, content: "旧问题" });
  await waitUntil(
    () => events.some((event) => event.type === "text-delta" && event.requestId === oldReceipt.requestId),
    "旧请求首段 delta"
  );
  assert.equal(service.cancel(ROLE, "wrong-request-id"), false);
  assert.equal(service.getConversation(ROLE).activeRequestId, oldReceipt.requestId);

  assert.equal(service.cancel(ROLE, oldReceipt.requestId), true);
  const cancelled = events[events.length - 1];
  if (cancelled?.type !== "cancelled") throw new Error("取消后应发出 cancelled 事件");
  assert.equal(cancelled.requestId, oldReceipt.requestId);
  assert.equal(cancelled.partialText, "旧半截");
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);
  assert.equal(service.cancel(ROLE, oldReceipt.requestId), false);

  const afterCancel = service.getConversation(ROLE);
  assert.equal(afterCancel.activeRequestId, null);
  assert.deepEqual(
    afterCancel.messages.map((message) => `${message.role}:${message.content}`),
    ["user:旧问题"]
  );

  const newReceipt = service.sendMessage({ role: ROLE, content: "新问题" });
  const newTerminal = await terminalOf(events, newReceipt.requestId);
  if (newTerminal.type !== "completed") throw new Error("新请求应完成");
  assert.equal(newTerminal.text, "新回答");

  const afterNew = service.getConversation(ROLE);
  assert.deepEqual(
    afterNew.messages.map((message) => `${message.role}:${message.content}`),
    ["user:旧问题", "user:新问题", "assistant:新回答"]
  );
  assert.deepEqual(provider.requests[1]?.request.messages, [
    { role: "user", content: "旧问题" },
    { role: "user", content: "新问题" }
  ]);

  const countBeforeLate = events.length;
  gate.resolve();
  await settle(6);
  assert.equal(events.length, countBeforeLate, "旧请求的迟到回调不得再发事件");
  assert.deepEqual(
    events
      .filter((event) => event.requestId === oldReceipt.requestId)
      .map((event) => event.type),
    ["started", "text-delta", "cancelled"]
  );
  assert.ok(!JSON.stringify(service.getConversation(ROLE)).includes("旧半截"));
  assert.ok(!JSON.stringify(service.getConversation(ROLE)).includes("旧迟到"));
});

test("ConversationService：中途错误保留 partialText 供展示，但不写入上下文；错误文本脱敏", async () => {
  const { provider, service, events } = createHarness();
  provider.enqueue(
    async function* broken() {
      yield { type: "text-delta", delta: "半截" };
      throw new LLMError("rate-limited");
    },
    streamScript(["好的"]),
    async function* rawFailure() {
      yield { type: "text-delta", delta: "另一个半截" };
      throw new Error(`RAW_UPSTREAM_SECRET ${KEY} network detail`);
    }
  );

  const first = service.sendMessage({ role: ROLE, content: "会失败的问题" });
  const firstTerminal = await terminalOf(events, first.requestId);
  if (firstTerminal.type !== "error") throw new Error("应收到 error 事件");
  assert.equal(firstTerminal.error.code, "rate-limited");
  assert.equal(firstTerminal.error.retryable, true);
  assert.equal(firstTerminal.partialText, "半截");
  assert.equal(service.getConversation(ROLE).activeRequestId, null);
  assert.deepEqual(
    service.getConversation(ROLE).messages.map((message) => message.role),
    ["user"]
  );
  await settle();
  assert.equal(provider.requests.length, 1, "收到部分回答后出错也不能静默重试");

  const second = service.sendMessage({ role: ROLE, content: "再试一次" });
  const secondTerminal = await terminalOf(events, second.requestId);
  if (secondTerminal.type !== "completed") throw new Error("第二次应完成");
  assert.equal(secondTerminal.text, "好的");
  assert.deepEqual(provider.requests[1]?.request.messages, [
    { role: "user", content: "会失败的问题" },
    { role: "user", content: "再试一次" }
  ]);
  assert.ok(!JSON.stringify(provider.requests[1]?.request.messages).includes("半截"));

  const third = service.sendMessage({ role: ROLE, content: "触发未知错误" });
  const thirdTerminal = await terminalOf(events, third.requestId);
  if (thirdTerminal.type !== "error") throw new Error("第三次应失败");
  assert.equal(thirdTerminal.error.code, "unknown-error");
  assert.equal(thirdTerminal.error.retryable, false);
  assert.equal(thirdTerminal.error.message, "发生未知错误，请稍后重试。");
  assert.equal(thirdTerminal.partialText, "另一个半截");
  assert.ok(!JSON.stringify(thirdTerminal).includes("RAW_UPSTREAM_SECRET"));
  assert.ok(!JSON.stringify(thirdTerminal).includes(KEY));
  assert.ok(!JSON.stringify(events).includes("RAW_UPSTREAM_SECRET"));
  assert.ok(!JSON.stringify(events).includes(KEY));
  assert.ok(!JSON.stringify(service.getConversation(ROLE)).includes("另一个半截"));
});

test("ConversationService：缺少密钥或凭据存储错误发出安全 error 事件，不调用 provider", async () => {
  const { provider, credentials, service, events } = createHarness();
  credentials.apiKey = null;
  const missing = service.sendMessage({ role: ROLE, content: "没配置" });
  const missingTerminal = await terminalOf(events, missing.requestId);
  if (missingTerminal.type !== "error") throw new Error("应收到 error");
  assert.equal(missingTerminal.error.code, "not-configured");
  assert.equal(missingTerminal.partialText, "");
  assert.equal(provider.requests.length, 0);
  assert.equal(service.getConversation(ROLE).activeRequestId, null);
  assert.deepEqual(
    service.getConversation(ROLE).messages.map((message) => message.role),
    ["user"]
  );

  credentials.apiKey = KEY;
  credentials.withApiKeyError = new LLMError("credential-store-error");
  const storeError = service.sendMessage({ role: ROLE, content: "存储错误" });
  const storeTerminal = await terminalOf(events, storeError.requestId);
  if (storeTerminal.type !== "error") throw new Error("应收到 error");
  assert.equal(storeTerminal.error.code, "credential-store-error");
  assert.equal(provider.requests.length, 0);

  credentials.withApiKeyError = null;
  provider.enqueue(streamScript(["恢复了"]));
  const recovered = service.sendMessage({ role: ROLE, content: "恢复" });
  const recoveredTerminal = await terminalOf(events, recovered.requestId);
  if (recoveredTerminal.type !== "completed") throw new Error("恢复后应完成");
  assert.equal(recoveredTerminal.text, "恢复了");
});

test("ConversationService：空白 completed 文本视为 empty-response，不写入上下文", async () => {
  const { provider, service, events } = createHarness();
  provider.enqueue(completeScript("   "));
  const receipt = service.sendMessage({ role: ROLE, content: "要不要回答" });
  const terminal = await terminalOf(events, receipt.requestId);
  if (terminal.type !== "error") throw new Error("应收到 error");
  assert.equal(terminal.error.code, "empty-response");
  assert.equal(terminal.partialText, "");
  assert.equal(service.getConversation(ROLE).activeRequestId, null);
  assert.deepEqual(
    service.getConversation(ROLE).messages.map((message) => message.role),
    ["user"]
  );
});

test("ConversationService：stream:false 只产生 started + completed，上下文仍正常更新", async () => {
  const { provider, service, events } = createHarness({ stream: false });
  provider.enqueue(
    completeScript("完整回答", { finishReason: "length", usage: USAGE, model: "deepseek-v4-pro" })
  );
  const receipt = service.sendMessage({ role: ROLE, content: "问" });
  const terminal = await terminalOf(events, receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应 completed");
  assert.deepEqual(
    events.map((event) => event.type),
    ["started", "completed"]
  );
  assert.equal(terminal.finishReason, "length");
  assert.deepEqual(terminal.usage, USAGE);
  assert.equal(terminal.model, "deepseek-v4-pro");
  assert.equal(provider.requests[0]?.request.stream, false);
  assert.deepEqual(
    service.getConversation(ROLE).messages.map((message) => message.content),
    ["问", "完整回答"]
  );
});

test("ConversationService：消息长度与上下文预算会截断旧历史，但快照保留到条数上限以内", async () => {
  const limits: Partial<LLMConversationLimits> = {
    maxMessageChars: 8,
    maxHistoryMessages: 10,
    maxContextChars: 10,
    maxOutputTokens: 77,
    timeoutMs: 1_234
  };
  const { provider, service, events } = createHarness({ limits });
  provider.enqueue(streamScript(["1111"]), streamScript(["2222"]));

  let caught: unknown;
  try {
    service.sendMessage({ role: ROLE, content: "123456789" });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof LLMError);
  assert.equal(caught.code, "invalid-request");
  assert.equal(provider.requests.length, 0);

  const first = service.sendMessage({ role: ROLE, content: "aaaa" });
  await terminalOf(events, first.requestId);
  assert.equal(provider.requests[0]?.request.maxTokens, 77);
  assert.equal(provider.requests[0]?.request.timeoutMs, 1_234);
  assert.deepEqual(provider.requests[0]?.request.messages, [
    { role: "user", content: "aaaa" }
  ]);

  const second = service.sendMessage({ role: ROLE, content: "bbbb" });
  await terminalOf(events, second.requestId);
  // The older [user "aaaa", assistant "1111"] turn no longer fits the budget;
  // it must be dropped as a complete turn rather than leaving an orphan
  // assistant before the current user input.
  assert.deepEqual(provider.requests[1]?.request.messages, [
    { role: "user", content: "bbbb" }
  ]);
  assert.ok(provider.requests[1]?.request.messages.every((m) => m.role !== "assistant"));
  const context = provider.requests[1]?.request.messages ?? [];
  const chars = context.reduce((total, message) => total + message.content.length, 0);
  assert.ok(chars <= 10, "上下文总字符数不能超过 maxContextChars");

  assert.throws(
    () =>
      new ConversationService({
        provider: new FakeProvider(),
        credentialStore: new MemoryCredentialStore(KEY),
        limits: { maxMessageChars: 20, maxContextChars: 10 }
      }),
    RangeError
  );
});

test("ConversationService：maxHistoryMessages 限制条数并保留最近消息", async () => {
  const { provider, service, events } = createHarness({
    limits: { maxMessageChars: 100, maxContextChars: 1_000, maxHistoryMessages: 3 }
  });
  provider.enqueue(streamScript(["a1"]), streamScript(["a2"]), streamScript(["a3"]));

  const first = service.sendMessage({ role: ROLE, content: "u1" });
  await terminalOf(events, first.requestId);
  const second = service.sendMessage({ role: ROLE, content: "u2" });
  await terminalOf(events, second.requestId);
  assert.deepEqual(
    service.getConversation(ROLE).messages.map((message) => `${message.role}:${message.content}`),
    ["user:u2", "assistant:a2"]
  );
  assert.equal(service.getConversation(ROLE).messages[0]?.role, "user");

  const third = service.sendMessage({ role: ROLE, content: "u3" });
  await terminalOf(events, third.requestId);
  assert.deepEqual(provider.requests[2]?.request.messages, [
    { role: "user", content: "u2" },
    { role: "assistant", content: "a2" },
    { role: "user", content: "u3" }
  ]);
  assert.ok(service.getConversation(ROLE).messages.length <= 3);
});

test("ConversationService：validateCredential 使用凭据校验且不泄露密钥", async () => {
  const { provider, credentials, service } = createHarness();
  const ok = await service.validateCredential();
  assert.deepEqual(ok, { ok: true });
  assert.equal(provider.validateCalls.length, 1);
  assert.equal(provider.validateCalls[0]?.apiKey, KEY);
  assert.equal(provider.validateCalls[0]?.timeoutMs, 60_000);

  provider.validateFailure = new LLMError("invalid-api-key");
  const invalid = await service.validateCredential();
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.error.code, "invalid-api-key");
  assert.ok(!JSON.stringify(invalid).includes(KEY));

  credentials.apiKey = null;
  const missing = await service.validateCredential();
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.error.code, "not-configured");
  assert.equal(provider.validateCalls.length, 2);
});

test("ConversationService：subscribe 退订幂等，退订后不再收事件", async () => {
  const { provider, service, events, unsubscribe } = createHarness();
  const extra: LLMStreamEvent[] = [];
  const unsubscribeExtra = service.subscribe((event) => extra.push(event));
  provider.enqueue(streamScript(["甲"]), streamScript(["乙"]));

  const first = service.sendMessage({ role: ROLE, content: "q1" });
  await terminalOf(events, first.requestId);
  assert.ok(extra.length > 0);

  unsubscribeExtra();
  unsubscribeExtra();
  const countBefore = extra.length;
  const second = service.sendMessage({ role: ROLE, content: "q2" });
  await terminalOf(events, second.requestId);
  await settle();
  assert.equal(extra.length, countBefore);

  unsubscribe();
  unsubscribe();
  assert.ok(events.length >= 4);
});
