import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMUsage } from "../../../shared/llm";
import type {
  ConversationEvent,
  ConversationSendReceipt
} from "../../../shared/llmConversation";
import { ConversationManager } from "../conversationManager";
import { LLMError } from "../errors";
import {
  completeScript,
  deferred,
  gatedScript,
  settle,
  streamScript,
  waitUntil
} from "./fakes";
import { FakeProvider, MemoryCredentialStore } from "./fakes";
import {
  ALL_CONVERSATION_ACTIONS,
  instituteAccess,
  workspaceAccess
} from "./fakeWorkspace";
import {
  EventLog,
  createManagerHarness,
  sendAndWait
} from "./managerHelpers";

const USAGE: LLMUsage = {
  promptTokens: 7,
  completionTokens: 11,
  totalTokens: 18,
  promptCacheHitTokens: 3,
  promptCacheMissTokens: 4,
  reasoningTokens: 1
};

function expectError(run: () => unknown, code: string): LLMError {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof LLMError);
    assert.equal(error.code, code);
    return error;
  }
  throw new Error(`应抛出 ${code}`);
}

function assertSeqStrict(events: readonly ConversationEvent[]): void {
  let previous = 0;
  for (const event of events) {
    assert.ok(event.seq > previous, `seq 应严格递增：${previous} -> ${event.seq}`);
    previous = event.seq;
  }
}

function isCompleted(
  event: ConversationEvent
): event is Extract<ConversationEvent, { type: "completed" }> {
  return event.type === "completed";
}

test("ConversationManager：所有入口校验作用域，越权时不泄露会话", () => {
  const { manager, workspace } = createManagerHarness();
  const owner = workspaceAccess("ws-a", "emp-a");
  const other = workspaceAccess("ws-b", "emp-b");

  expectError(() => manager.listConversations(owner), "access-denied");
  expectError(() => manager.createConversation(owner, { role: "assistant" }), "access-denied");
  workspace.grant(owner);
  const conversation = manager.createConversation(owner, { role: "assistant" });

  expectError(() => manager.listConversations(other), "access-denied");
  expectError(() => manager.getConversation(other, conversation.conversationId), "access-denied");
  expectError(
    () => manager.sendMessage(other, conversation.conversationId, { content: "hack" }),
    "access-denied"
  );
  expectError(
    () => manager.subscribe(other, conversation.conversationId, () => undefined),
    "access-denied"
  );
  expectError(
    () => manager.cancelRequest(other, conversation.conversationId, "no-such-request"),
    "access-denied"
  );
  expectError(
    () => manager.closeConversation(other, conversation.conversationId),
    "access-denied"
  );
  expectError(
    () => manager.resetConversation(other, conversation.conversationId),
    "access-denied"
  );
  expectError(() => manager.releaseWorkspace(other), "access-denied");
  expectError(() => manager.getManagerStats(other), "access-denied");

  // The other employee has a grant for their own scope, but not for this
  // conversation. It must look exactly like a missing conversation.
  workspace.grant(other);
  expectError(
    () => manager.getConversation(other, conversation.conversationId),
    "conversation-not-found"
  );
  expectError(
    () => manager.sendMessage(other, conversation.conversationId, { content: "x" }),
    "conversation-not-found"
  );
  expectError(
    () => manager.subscribe(other, conversation.conversationId, () => undefined),
    "conversation-not-found"
  );
  expectError(
    () => manager.cancelRequest(other, conversation.conversationId, "unknown"),
    "conversation-not-found"
  );
  expectError(
    () => manager.closeConversation(other, conversation.conversationId),
    "conversation-not-found"
  );
  expectError(
    () => manager.resetConversation(other, conversation.conversationId),
    "conversation-not-found"
  );
  assert.deepEqual(manager.listConversations(other), []);

  // Same workspace, different employee.
  const colleague = workspaceAccess("ws-a", "emp-b");
  workspace.grant(colleague);
  expectError(
    () => manager.getConversation(colleague, conversation.conversationId),
    "conversation-not-found"
  );
  assert.deepEqual(manager.listConversations(colleague), []);
  assert.equal(manager.listConversations(owner).length, 1);

  // Malformed access is rejected before touching any map.
  expectError(
    () =>
      manager.getConversation(
        { scope: { kind: "workspace" }, employeeId: "emp-a" } as never,
        conversation.conversationId
      ),
    "invalid-request"
  );
});

test("ConversationManager：validator 抛错按拒绝处理，异常文本不穿透", () => {
  const manager = new ConversationManager({
    provider: new FakeProvider(),
    credentialStore: new MemoryCredentialStore(),
    accessValidator: {
      isAuthorized() {
        throw new Error("sensitive validator crash");
      }
    }
  });
  const error = expectError(
    () => manager.listConversations(workspaceAccess("ws-a", "emp-a")),
    "access-denied"
  );
  assert.ok(!error.message.includes("sensitive validator crash"));
});

test("ConversationManager：工作区、员工、多会话和研究院主会话都相互隔离", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const annaA = workspaceAccess("ws-a", "emp-anna");
  const annaB = workspaceAccess("ws-b", "emp-anna");
  const bobA = workspaceAccess("ws-a", "emp-bob");
  const annaInstitute = instituteAccess("emp-anna");
  for (const access of [annaA, annaB, bobA, annaInstitute]) workspace.grant(access);

  const a = manager.createConversation(annaA, { role: "assistant" });
  const b = manager.createConversation(annaB, { role: "researcher" });
  const c = manager.createConversation(annaA, { role: "assistant" });
  const d = manager.createConversation(annaInstitute, { role: "assistant" });
  const e = manager.createConversation(bobA, { role: "reviewer" });

  const ids = new Set([a, b, c, d, e].map((item) => item.conversationId));
  assert.equal(ids.size, 5);

  const answers = [
    ["ALPHA-QUESTION", ["ALPHA-ANSWER"]],
    ["BRAVO-QUESTION", ["BRAVO-ANSWER"]],
    ["CHARLIE-QUESTION", ["CHARLIE-ANSWER"]],
    ["INSTITUTE-QUESTION", ["INSTITUTE-ANSWER"]],
    ["ECHO-QUESTION", ["ECHO-ANSWER"]]
  ] as const;
  const conversations = [a, b, c, d, e];
  const accesses = [annaA, annaB, annaA, annaInstitute, bobA];
  for (let index = 0; index < conversations.length; index += 1) {
    const conversation = conversations[index];
    const access = accesses[index];
    const pair = answers[index];
    assert.ok(conversation !== undefined && access !== undefined && pair !== undefined);
    const result = await sendAndWait(
      manager,
      provider,
      access,
      conversation.conversationId,
      { content: pair[0] },
      streamScript(pair[1])
    );
    assert.equal(result.terminal.type, "completed");
  }

  assert.deepEqual(
    manager.getConversation(annaA, a.conversationId).messages.map((item) => item.content),
    ["ALPHA-QUESTION", "ALPHA-ANSWER"]
  );
  assert.deepEqual(
    manager.getConversation(annaB, b.conversationId).messages.map((item) => item.content),
    ["BRAVO-QUESTION", "BRAVO-ANSWER"]
  );
  assert.deepEqual(
    manager.getConversation(annaA, c.conversationId).messages.map((item) => item.content),
    ["CHARLIE-QUESTION", "CHARLIE-ANSWER"]
  );
  assert.deepEqual(
    manager.getConversation(annaInstitute, d.conversationId).messages.map((item) => item.content),
    ["INSTITUTE-QUESTION", "INSTITUTE-ANSWER"]
  );
  assert.deepEqual(
    manager.getConversation(bobA, e.conversationId).messages.map((item) => item.content),
    ["ECHO-QUESTION", "ECHO-ANSWER"]
  );

  for (let index = 0; index < 5; index += 1) {
    const request = provider.requests[index]?.request;
    assert.ok(request !== undefined);
    const joined = request.messages.map((item) => item.content).join("\n---\n");
    assert.ok(joined.includes(answers[index]?.[0] ?? ""));
    for (let other = 0; other < 5; other += 1) {
      if (other === index) continue;
      assert.ok(!joined.includes(answers[other]?.[0] ?? ""));
      assert.ok(!joined.includes(answers[other]?.[1][0] ?? ""));
    }
  }

  const idsOf = (access: typeof annaA): string[] =>
    manager
      .listConversations(access)
      .map((summary) => summary.conversationId)
      .sort();
  assert.deepEqual(idsOf(annaA), [a.conversationId, c.conversationId].sort());
  assert.deepEqual(idsOf(annaB), [b.conversationId]);
  assert.deepEqual(idsOf(bobA), [e.conversationId]);
  assert.deepEqual(idsOf(annaInstitute), [d.conversationId]);

  expectError(() => manager.getConversation(annaA, b.conversationId), "conversation-not-found");
  expectError(
    () => manager.getConversation(annaB, a.conversationId),
    "conversation-not-found"
  );
  expectError(() => manager.getConversation(annaA, d.conversationId), "conversation-not-found");
  expectError(
    () => manager.getConversation(annaInstitute, a.conversationId),
    "conversation-not-found"
  );
});

test("ConversationManager：标准流式事件带 scope/employee/seq，快照与事件一致", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, {
    role: "assistant",
    title: "标准流"
  });
  const log = new EventLog();
  const subscription = manager.subscribe(access, conversation.conversationId, log.listener);
  assert.equal(subscription.cursor, 0);
  assert.equal(subscription.snapshot.status, "idle");
  assert.equal(subscription.snapshot.activeRequest, null);

  provider.enqueue(streamScript(["你", "好"], { usage: USAGE, finishReason: "stop" }));
  const receipt = manager.sendMessage(access, conversation.conversationId, {
    content: "  你好  "
  });
  assert.equal(receipt.startedSeq, 1);
  assert.equal(receipt.contextEpoch, 0);

  const terminal = await log.waitForTerminal(receipt.requestId);
  if (!isCompleted(terminal)) throw new Error("应收到 completed");
  assert.equal(terminal.text, "你好");
  assert.equal(terminal.usage?.totalTokens, 18);
  assert.equal(terminal.messageId, receipt.assistantMessageId);

  assert.deepEqual(
    log.events.map((event) => event.type),
    ["started", "text-delta", "text-delta", "completed"]
  );
  assert.deepEqual(log.events.map((event) => event.seq), [1, 2, 3, 4]);
  for (const event of log.events) {
    assert.deepEqual(event.scope, { kind: "workspace", workspaceId: "ws-a" });
    assert.equal(event.employeeId, "emp-a");
    assert.equal(event.role, "assistant");
    assert.equal(event.conversationId, conversation.conversationId);
    assert.equal(event.contextEpoch, 0);
    assert.equal(event.requestId, receipt.requestId);
    assert.equal(typeof event.at, "number");
  }
  assertSeqStrict(log.events);

  const started = log.events[0];
  if (started?.type !== "started") throw new Error("应 started");
  assert.equal(started.userMessageId, receipt.userMessageId);
  assert.equal(started.assistantMessageId, receipt.assistantMessageId);
  assert.equal(started.model, "deepseek-flash");

  const deltaEvents = log.events.filter((event) => event.type === "text-delta");
  assert.deepEqual(
    deltaEvents.map((event) => (event.type === "text-delta" ? event.delta : "")),
    ["你", "好"]
  );

  const after = manager.getConversation(access, conversation.conversationId);
  assert.equal(after.status, "idle");
  assert.equal(after.activeRequest, null);
  assert.equal(after.lastSeq, 4);
  assert.equal(after.contextEpoch, 0);
  assert.equal(after.updatedAt, terminal.at);
  assert.deepEqual(after.messages.map((item) => item.role), ["user", "assistant"]);
  assert.equal(after.messages[0]?.id, receipt.userMessageId);
  assert.equal(after.messages[1]?.id, terminal.messageId);
  assert.equal(after.messages[0]?.content, "你好");
  assert.equal(after.messages[1]?.content, "你好");
  assert.equal(after.messages[1]?.requestId, receipt.requestId);

  const request = provider.requests[0]?.request;
  assert.ok(request !== undefined);
  assert.equal(request.messages[request.messages.length - 1]?.content, "你好");
  assert.equal(request.maxTokens, 2_048);
  assert.equal(request.timeoutMs, 60_000);
  assert.equal(request.signal?.aborted, false);

  subscription.unsubscribe();
  log.dispose();
});

test("ConversationManager：返回的快照和事件被冻结，外部修改不能破坏内部状态", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const result = await sendAndWait(
    manager,
    provider,
    access,
    conversation.conversationId,
    { content: "问" },
    streamScript(["答"])
  );
  const snapshot = manager.getConversation(access, conversation.conversationId);
  assert.ok(Object.isFrozen(snapshot));
  assert.ok(Object.isFrozen(snapshot.scope));
  assert.ok(Object.isFrozen(snapshot.messages));
  assert.ok(Object.isFrozen(snapshot.messages[0]));
  assert.ok(Object.isFrozen(result.events[0]));
  assert.ok(Object.isFrozen(result.events[0]?.scope));

  assert.throws(() => {
    (snapshot.messages as unknown as { push(value: unknown): number }).push({
      id: "hacked"
    });
  }, TypeError);
  assert.throws(() => {
    (snapshot.messages[0] as unknown as { content: string }).content = "hacked";
  }, TypeError);
  assert.throws(() => {
    (snapshot.scope as unknown as { workspaceId: string }).workspaceId = "ws-hacked";
  }, TypeError);
  assert.throws(() => {
    (result.events[0] as unknown as { type: string }).type = "hacked";
  }, TypeError);

  const again = manager.getConversation(access, conversation.conversationId);
  assert.equal(again.scope.kind, "workspace");
  if (again.scope.kind === "workspace") assert.equal(again.scope.workspaceId, "ws-a");
  assert.equal(again.messages.length, 2);
  assert.equal(again.messages[0]?.content, "问");
  assert.equal(again.messages[1]?.content, "答");
  assert.equal(result.events[0]?.type, "started");

  expectError(
    () =>
      manager.sendMessage(access, conversation.conversationId, {
        content: "x".repeat(8_001)
      }),
    "invalid-request"
  );
  assert.equal(manager.getConversation(access, conversation.conversationId).messages.length, 2);
});

test("ConversationManager：同一会话重复提交 busy；不同会话并行；取消一个不影响另一个", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const first = manager.createConversation(access, { role: "assistant" });
  const second = manager.createConversation(access, { role: "assistant" });
  const logFirst = new EventLog();
  const logSecond = new EventLog();
  const subFirst = manager.subscribe(access, first.conversationId, logFirst.listener);
  const subSecond = manager.subscribe(access, second.conversationId, logSecond.listener);

  const gateFirst = deferred<void>();
  const gateSecond = deferred<void>();
  provider.enqueue(
    gatedScript("a1", gateFirst, ["a2"]),
    gatedScript("b1", gateSecond, ["b2"])
  );

  const firstReceipt = manager.sendMessage(access, first.conversationId, { content: "Q1" });
  await logFirst.waitFor(
    (event) => event.requestId === firstReceipt.requestId && event.type === "text-delta",
    "Q1 首个 delta"
  );
  const secondReceipt = manager.sendMessage(access, second.conversationId, { content: "Q2" });
  await logSecond.waitFor(
    (event) => event.requestId === secondReceipt.requestId && event.type === "text-delta",
    "Q2 首个 delta"
  );

  expectError(
    () => manager.sendMessage(access, first.conversationId, { content: "duplicate" }),
    "conversation-busy"
  );
  assert.equal(provider.requests.length, 2);
  assert.equal(logFirst.events.filter((event) => event.type === "started").length, 1);
  assert.equal(logSecond.events.filter((event) => event.type === "started").length, 1);

  const activeFirst = manager.getConversation(access, first.conversationId);
  const activeSecond = manager.getConversation(access, second.conversationId);
  assert.equal(activeFirst.status, "streaming");
  assert.equal(activeFirst.activeRequest?.partialText, "a1");
  assert.equal(activeSecond.activeRequest?.partialText, "b1");
  assert.equal(provider.requests[0]?.request.signal?.aborted, false);
  assert.equal(provider.requests[1]?.request.signal?.aborted, false);

  assert.equal(
    manager.cancelRequest(access, first.conversationId, firstReceipt.requestId),
    true
  );
  assert.equal(
    manager.cancelRequest(access, first.conversationId, firstReceipt.requestId),
    false
  );
  assert.equal(
    manager.cancelRequest(access, first.conversationId, "wrong-request"),
    false
  );
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);
  assert.equal(provider.requests[1]?.request.signal?.aborted, false);
  const cancelled = await logFirst.waitForTerminal(firstReceipt.requestId);
  if (cancelled.type !== "cancelled") throw new Error("应 cancelled");
  assert.equal(cancelled.partialText, "a1");
  assert.equal(cancelled.reason, "requested");
  assert.equal(manager.getConversation(access, first.conversationId).status, "idle");
  assert.deepEqual(manager.getConversation(access, first.conversationId).messages.map((m) => m.content), ["Q1"]);
  assert.equal(manager.getConversation(access, second.conversationId).status, "streaming");

  const beforeLate = logFirst.events.length;
  gateFirst.resolve();
  await settle();
  assert.equal(logFirst.events.length, beforeLate);
  assert.equal(manager.getConversation(access, first.conversationId).messages.length, 1);

  gateSecond.resolve();
  const secondTerminal = await logSecond.waitForTerminal(secondReceipt.requestId);
  if (secondTerminal.type !== "completed") throw new Error("Q2 应完成");
  assert.equal(secondTerminal.text, "b1b2");
  assert.deepEqual(
    manager.getConversation(access, second.conversationId).messages.map((m) => m.content),
    ["Q2", "b1b2"]
  );

  assert.deepEqual(
    logFirst.eventsFor(firstReceipt.requestId).map((event) => event.type),
    ["started", "text-delta", "cancelled"]
  );
  assertSeqStrict(logFirst.events);
  assertSeqStrict(logSecond.events);
  subFirst.unsubscribe();
  subSecond.unsubscribe();
  logFirst.dispose();
  logSecond.dispose();
});

test("ConversationManager：生成中关闭 → cancelled(closed)+closed；之后拒绝发送/订阅且 close 幂等", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const log = new EventLog();
  const subscription = manager.subscribe(access, conversation.conversationId, log.listener);
  const gate = deferred<void>();
  provider.enqueue(gatedScript("部分", gate, ["不应出现"]));

  const receipt = manager.sendMessage(access, conversation.conversationId, { content: "问" });
  await log.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "关闭前 delta"
  );

  assert.equal(manager.closeConversation(access, conversation.conversationId), true);
  assert.equal(manager.closeConversation(access, conversation.conversationId), false);

  const cancelled = log.events.find(
    (event) => event.requestId === receipt.requestId && event.type === "cancelled"
  );
  if (cancelled?.type !== "cancelled") throw new Error("应 cancelled");
  assert.equal(cancelled.reason, "closed");
  assert.equal(cancelled.partialText, "部分");
  const closed = log.events[log.events.length - 1];
  if (closed?.type !== "closed") throw new Error("应 closed");
  assert.equal(closed.reason, "closed");
  assert.ok(closed.seq > cancelled.seq);
  assert.deepEqual(
    log.events.slice(-2).map((event) => event.type),
    ["cancelled", "closed"]
  );

  const after = manager.getConversation(access, conversation.conversationId);
  assert.equal(after.status, "closed");
  assert.equal(after.activeRequest, null);
  assert.equal(after.closeReason, "closed");
  assert.deepEqual(after.messages.map((message) => message.content), ["问"]);
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);
  assert.equal(manager.cancelRequest(access, conversation.conversationId, receipt.requestId), false);
  expectError(
    () => manager.sendMessage(access, conversation.conversationId, { content: "再问" }),
    "conversation-closed"
  );
  expectError(
    () => manager.subscribe(access, conversation.conversationId, () => undefined),
    "conversation-closed"
  );
  expectError(
    () => manager.resetConversation(access, conversation.conversationId),
    "conversation-closed"
  );

  const stats = manager.getManagerStats(access);
  assert.equal(stats.closedConversationCount, 1);
  assert.equal(stats.streamingConversationCount, 0);
  assert.equal(stats.subscriptionCount, 0);

  const countAtClose = log.events.length;
  gate.resolve();
  await settle();
  assert.equal(log.events.length, countAtClose);
  assertSeqStrict(log.events);
  subscription.unsubscribe();
  log.dispose();
});

test("ConversationManager：生成中 reset → cancelled(reset)+context-reset；旧上下文/旧请求不再出现", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const log = new EventLog();
  const subscription = manager.subscribe(access, conversation.conversationId, log.listener);
  const gate = deferred<void>();
  provider.enqueue(gatedScript("旧半截", gate, ["旧迟到"]));

  const oldReceipt = manager.sendMessage(access, conversation.conversationId, {
    content: "旧问题"
  });
  await log.waitFor(
    (event) => event.requestId === oldReceipt.requestId && event.type === "text-delta",
    "reset 前 delta"
  );
  assert.equal(manager.getConversation(access, conversation.conversationId).status, "streaming");

  manager.resetConversation(access, conversation.conversationId);
  const cancelled = log.events.find(
    (event) => event.requestId === oldReceipt.requestId && event.type === "cancelled"
  );
  if (cancelled?.type !== "cancelled") throw new Error("应 cancelled");
  assert.equal(cancelled.reason, "reset");
  assert.equal(cancelled.contextEpoch, 0);
  assert.equal(cancelled.partialText, "旧半截");
  const reset = log.events[log.events.length - 1];
  if (reset?.type !== "context-reset") throw new Error("应 context-reset");
  assert.equal(reset.contextEpoch, 1);
  assert.equal(reset.clearedMessageCount, 1);
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);

  const cleared = manager.getConversation(access, conversation.conversationId);
  assert.equal(cleared.status, "idle");
  assert.equal(cleared.contextEpoch, 1);
  assert.deepEqual(cleared.messages, []);
  assert.equal(cleared.activeRequest, null);

  provider.enqueue(streamScript(["新回答"]));
  const newReceipt = manager.sendMessage(access, conversation.conversationId, {
    content: "新问题"
  });
  assert.equal(newReceipt.contextEpoch, 1);
  gate.resolve();
  const newTerminal = await log.waitForTerminal(newReceipt.requestId);
  if (newTerminal.type !== "completed") throw new Error("新请求应完成");
  assert.equal(newTerminal.text, "新回答");
  await settle();

  const newRequest = provider.requests[1]?.request;
  assert.ok(newRequest !== undefined);
  const joined = newRequest.messages.map((item) => item.content).join("\n");
  assert.ok(joined.includes("新问题"));
  assert.ok(!joined.includes("旧问题"));
  assert.ok(!joined.includes("旧半截"));
  assert.ok(!joined.includes("旧迟到"));
  assert.ok(!joined.includes("旧回答"));

  const after = manager.getConversation(access, conversation.conversationId);
  assert.equal(after.contextEpoch, 1);
  assert.deepEqual(after.messages.map((item) => item.content), ["新问题", "新回答"]);
  assert.ok(!JSON.stringify(after).includes("旧半截"));
  assert.deepEqual(
    log.eventsFor(oldReceipt.requestId).map((event) => event.type),
    ["started", "text-delta", "cancelled"]
  );
  assert.deepEqual(
    log.events
      .filter((event) => event.requestId === newReceipt.requestId)
      .map((event) => event.type),
    ["started", "text-delta", "completed"]
  );
  assertSeqStrict(log.events);
  subscription.unsubscribe();
  log.dispose();
});

test("ConversationManager：生成中释放工作区，取消该区活跃请求并移除该区记录，其他区不受影响", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const accessA = workspaceAccess("ws-a", "emp-a");
  const accessB = workspaceAccess("ws-b", "emp-a");
  workspace.grant(accessA);
  workspace.grant(accessB);
  const activeA = manager.createConversation(accessA, { role: "assistant" });
  const idleA = manager.createConversation(accessA, { role: "assistant" });
  const activeB = manager.createConversation(accessB, { role: "assistant" });
  const logActiveA = new EventLog();
  const logIdleA = new EventLog();
  const logB = new EventLog();
  manager.subscribe(accessA, activeA.conversationId, logActiveA.listener);
  manager.subscribe(accessA, idleA.conversationId, logIdleA.listener);
  manager.subscribe(accessB, activeB.conversationId, logB.listener);

  const gateA = deferred<void>();
  const gateB = deferred<void>();
  provider.enqueue(
    gatedScript("A部分", gateA, ["A迟到"]),
    gatedScript("B部分", gateB, ["B迟到"])
  );
  const receiptA = manager.sendMessage(accessA, activeA.conversationId, { content: "AQ" });
  await logActiveA.waitFor(
    (event) => event.requestId === receiptA.requestId && event.type === "text-delta",
    "A delta"
  );
  const receiptB = manager.sendMessage(accessB, activeB.conversationId, { content: "BQ" });
  await logB.waitFor(
    (event) => event.requestId === receiptB.requestId && event.type === "text-delta",
    "B delta"
  );

  assert.equal(manager.releaseWorkspace(accessA), 2);
  assert.equal(manager.releaseWorkspace(accessA), 0);

  const cancelledA = logActiveA.events.find(
    (event) => event.requestId === receiptA.requestId && event.type === "cancelled"
  );
  if (cancelledA?.type !== "cancelled") throw new Error("A 应 cancelled");
  assert.equal(cancelledA.reason, "workspace-released");
  const closedA = logActiveA.events[logActiveA.events.length - 1];
  if (closedA?.type !== "closed") throw new Error("A 应 closed");
  assert.equal(closedA.reason, "workspace-released");
  assert.deepEqual(logIdleA.events.map((event) => event.type), ["closed"]);
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);
  assert.equal(provider.requests[1]?.request.signal?.aborted, false);
  assert.equal(manager.getConversation(accessB, activeB.conversationId).status, "streaming");

  expectError(
    () => manager.getConversation(accessA, activeA.conversationId),
    "conversation-not-found"
  );
  assert.deepEqual(manager.listConversations(accessA), []);
  assert.deepEqual(manager.listConversations(accessB).map((item) => item.conversationId), [
    activeB.conversationId
  ]);
  const stats = manager.getManagerStats(accessA);
  assert.equal(stats.conversationCount, 1);
  assert.equal(stats.streamingConversationCount, 1);
  assert.equal(stats.subscriptionCount, 1);
  const workspaceUsage = manager.getWorkspaceUsage(accessA);
  assert.equal(workspaceUsage.requests.cancelled, 1);
  assert.equal(workspaceUsage.requests.total, 1);
  assert.equal(workspaceUsage.requestsWithoutUsage, 1);

  // Released records no longer consume the conversation capacity.
  const fresh = manager.createConversation(accessA, { role: "assistant" });
  assert.equal(fresh.status, "idle");
  const logFresh = new EventLog();
  manager.subscribe(accessA, fresh.conversationId, logFresh.listener);

  gateB.resolve();
  const terminalB = await logB.waitForTerminal(receiptB.requestId);
  if (terminalB.type !== "completed") throw new Error("B 应不受影响并完成");
  assert.equal(terminalB.text, "B部分B迟到");

  const beforeLate = logActiveA.events.length;
  gateA.resolve();
  await settle();
  assert.equal(logActiveA.events.length, beforeLate);
  // The released conversation's late provider data must not reach the new
  // conversation created after release.
  assert.equal(logFresh.events.length, 0);
  assert.deepEqual(
    manager.getConversation(accessA, fresh.conversationId).messages,
    []
  );
  provider.enqueue(streamScript(["fresh-answer"]));
  const freshReceipt = manager.sendMessage(accessA, fresh.conversationId, {
    content: "fresh-question"
  });
  const freshTerminal = await logFresh.waitForTerminal(freshReceipt.requestId);
  if (freshTerminal.type !== "completed") throw new Error("新会话应正常完成");
  assert.equal(freshTerminal.text, "fresh-answer");
  const freshRequest = provider.requests[2]?.request;
  assert.ok(freshRequest !== undefined);
  const freshJoined = freshRequest.messages.map((item) => item.content).join("\n");
  assert.ok(freshJoined.includes("fresh-question"));
  assert.ok(!freshJoined.includes("A-question"));
  assert.ok(!freshJoined.includes("A部分"));
  assert.deepEqual(
    manager.getConversation(accessA, fresh.conversationId).messages.map((item) => item.content),
    ["fresh-question", "fresh-answer"]
  );
  assertSeqStrict(logActiveA.events);
  assertSeqStrict(logB.events);
  logActiveA.dispose();
  logIdleA.dispose();
  logB.dispose();
  logFresh.dispose();
});

test("ConversationManager：dispose 取消活跃请求、清理全部状态；重复调用安全且之后拒绝操作", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const active = manager.createConversation(access, { role: "assistant" });
  const idle = manager.createConversation(access, { role: "assistant" });
  const logActive = new EventLog();
  const logIdle = new EventLog();
  manager.subscribe(access, active.conversationId, logActive.listener);
  manager.subscribe(access, idle.conversationId, logIdle.listener);
  const gate = deferred<void>();
  provider.enqueue(gatedScript("半截", gate, ["迟到"]));
  const receipt = manager.sendMessage(access, active.conversationId, { content: "问" });
  await logActive.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "dispose 前 delta"
  );

  manager.dispose();
  manager.dispose();

  assert.deepEqual(
    logActive.events.slice(-2).map((event) => event.type),
    ["cancelled", "closed"]
  );
  const cancelled = logActive.events[logActive.events.length - 2];
  if (cancelled?.type !== "cancelled") throw new Error("应 cancelled");
  assert.equal(cancelled.reason, "manager-disposed");
  const closed = logActive.events[logActive.events.length - 1];
  if (closed?.type !== "closed") throw new Error("应 closed");
  assert.equal(closed.reason, "manager-disposed");
  assert.deepEqual(logIdle.events.map((event) => event.type), ["closed"]);
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);

  expectError(
    () => manager.getConversation(access, active.conversationId),
    "invalid-request"
  );
  expectError(
    () => manager.sendMessage(access, active.conversationId, { content: "x" }),
    "invalid-request"
  );
  expectError(() => manager.listConversations(access), "invalid-request");
  expectError(() => manager.getRunUsage(instituteAccess("emp-a")), "invalid-request");

  const stats = manager.getManagerStats(access);
  assert.deepEqual(stats, {
    conversationCount: 0,
    idleConversationCount: 0,
    streamingConversationCount: 0,
    closedConversationCount: 0,
    activeRequestCount: 0,
    subscriptionCount: 0,
    queuedEventCount: 0,
    usageRecordCount: 0
  });

  const before = logActive.events.length;
  gate.resolve();
  await settle();
  assert.equal(logActive.events.length, before);
  assert.equal(logIdle.events.length, 1);
  logActive.dispose();
  logIdle.dispose();
});

test("ConversationManager：退订后重订获得当前 partial；快照+增量不丢字不重复；完成后不回退", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const other = manager.createConversation(access, { role: "assistant" });
  const logFirst = new EventLog();
  const firstSubscription = manager.subscribe(
    access,
    conversation.conversationId,
    logFirst.listener
  );
  const gate = deferred<void>();
  provider.enqueue(gatedScript("你", gate, ["好"]));
  const receipt = manager.sendMessage(access, conversation.conversationId, { content: "问" });
  await logFirst.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "首个 delta"
  );

  firstSubscription.unsubscribe();
  // "Switching the current view" is just a read of another conversation and
  // an independent subscription; it must not cancel the running request.
  manager.getConversation(access, other.conversationId);
  assert.equal(provider.requests[0]?.request.signal?.aborted, false);
  const countAfterUnsubscribe = logFirst.events.length;

  const logSecond = new EventLog();
  const secondSubscription = manager.subscribe(
    access,
    conversation.conversationId,
    logSecond.listener
  );
  assert.equal(secondSubscription.snapshot.status, "streaming");
  assert.equal(secondSubscription.snapshot.activeRequest?.partialText, "你");
  assert.equal(secondSubscription.cursor, secondSubscription.snapshot.lastSeq);
  assert.equal(logSecond.events.length, 0);

  gate.resolve();
  const terminal = await logSecond.waitForTerminal(receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应 completed");
  assert.equal(terminal.text, "你好");

  assert.deepEqual(
    logSecond.events.map((event) => event.type),
    ["text-delta", "completed"]
  );
  assert.ok(logSecond.events.every((event) => event.seq > secondSubscription.cursor));
  const missedDelta = logSecond.events[0];
  if (missedDelta?.type !== "text-delta") throw new Error("应 text-delta");
  assert.equal(missedDelta.delta, "好");
  assert.equal(
    `${secondSubscription.snapshot.activeRequest?.partialText ?? ""}${missedDelta.delta}`,
    terminal.text
  );
  assert.equal(logFirst.events.length, countAfterUnsubscribe);
  assertSeqStrict(logSecond.events);

  const after = manager.getConversation(access, conversation.conversationId);
  assert.equal(after.status, "idle");
  assert.equal(after.activeRequest, null);
  assert.equal(after.lastSeq, terminal.seq);
  assert.deepEqual(after.messages.map((message) => message.content), ["问", "你好"]);

  const logThird = new EventLog();
  const thirdSubscription = manager.subscribe(
    access,
    conversation.conversationId,
    logThird.listener
  );
  assert.equal(thirdSubscription.snapshot.status, "idle");
  assert.equal(thirdSubscription.snapshot.activeRequest, null);
  assert.equal(thirdSubscription.cursor, after.lastSeq);
  assert.equal(logThird.events.length, 0);
  await settle();
  assert.equal(logThird.events.length, 0);

  secondSubscription.unsubscribe();
  thirdSubscription.unsubscribe();
  logFirst.dispose();
  logSecond.dispose();
  logThird.dispose();
});

test("ConversationManager：监听器抛错不影响其他订阅；回调内取消保持 started→cancelled 顺序", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const logA = new EventLog();
  const logB = new EventLog();
  let cancelledByA = false;

  const originalConsoleError = console.error;
  console.error = () => undefined;
  try {
    const subThrow = manager.subscribe(access, conversation.conversationId, () => {
      throw new Error("subscriber boom");
    });
    const subA = manager.subscribe(access, conversation.conversationId, (event) => {
      logA.listener(event);
      if (event.type === "started" && !cancelledByA) {
        cancelledByA = true;
        assert.equal(
          manager.cancelRequest(access, conversation.conversationId, event.requestId),
          true
        );
      }
    });
    const subB = manager.subscribe(access, conversation.conversationId, logB.listener);

    const receipt = manager.sendMessage(access, conversation.conversationId, {
      content: "cancel me"
    });
    assert.deepEqual(logA.events.map((event) => event.type), ["started", "cancelled"]);
    assert.deepEqual(logB.events.map((event) => event.type), ["started", "cancelled"]);
    assert.deepEqual(
      logB.events.map((event) => event.seq),
      logA.events.map((event) => event.seq)
    );
    assert.deepEqual(
      logB.events.map((event) => event.seq),
      [1, 2]
    );
    assert.equal(logB.events[0]?.requestId, receipt.requestId);
    assertSeqStrict(logB.events);
    assert.equal(provider.requests.length, 0, "started 中取消后不应调用 provider");
    assert.equal(manager.getConversation(access, conversation.conversationId).status, "idle");
    assert.equal(logB.events[0]?.type, "started");
    assert.equal(logB.events[1]?.type, "cancelled");
    if (logB.events[1]?.type === "cancelled") {
      assert.equal(logB.events[1].reason, "requested");
      assert.equal(logB.events[1].partialText, "");
    }

    provider.enqueue(streamScript(["恢复"]));
    const second = manager.sendMessage(access, conversation.conversationId, {
      content: "new question"
    });
    const secondTerminal = await logB.waitForTerminal(second.requestId);
    if (secondTerminal.type !== "completed") throw new Error("第二次请求应完成");
    assert.equal(secondTerminal.text, "恢复");
    assert.ok(cancelledByA);
    assert.deepEqual(
      logB.events.map((event) => event.type),
      ["started", "cancelled", "started", "text-delta", "completed"]
    );
    assertSeqStrict(logB.events);
    subThrow.unsubscribe();
    subA.unsubscribe();
    subB.unsubscribe();
  } finally {
    console.error = originalConsoleError;
  }
  logA.dispose();
  logB.dispose();
});

test("ConversationManager：在 completed 回调中发起下一请求被接受并保持事件顺序", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const log = new EventLog();
  let nextReceipt: ConversationSendReceipt | null = null;
  let requested = false;
  const subscription = manager.subscribe(access, conversation.conversationId, (event) => {
    log.listener(event);
    if (event.type === "completed" && !requested) {
      requested = true;
      nextReceipt = manager.sendMessage(access, conversation.conversationId, {
        content: "第二问"
      });
    }
  });

  provider.enqueue(streamScript(["第一答"]), streamScript(["第二答"]));
  const first = manager.sendMessage(access, conversation.conversationId, { content: "第一问" });
  const firstTerminal = await log.waitForTerminal(first.requestId);
  if (firstTerminal.type !== "completed") throw new Error("第一问应完成");
  assert.ok(nextReceipt !== null, "completed 回调内应成功发起第二问");
  const secondReceipt = nextReceipt as ConversationSendReceipt;
  const secondTerminal = await log.waitForTerminal(secondReceipt.requestId);
  if (secondTerminal.type !== "completed") throw new Error("第二问应完成");
  assert.equal(secondTerminal.text, "第二答");

  assert.deepEqual(
    log.events.map((event) => event.type),
    ["started", "text-delta", "completed", "started", "text-delta", "completed"]
  );
  assert.deepEqual(log.events.map((event) => event.seq), [1, 2, 3, 4, 5, 6]);
  assertSeqStrict(log.events);
  const secondRequest = provider.requests[1]?.request;
  assert.ok(secondRequest !== undefined);
  assert.ok(secondRequest.messages.some((message) => message.content === "第一答"));
  assert.deepEqual(
    manager
      .getConversation(access, conversation.conversationId)
      .messages.map((message) => message.content),
    ["第一问", "第一答", "第二问", "第二答"]
  );
  subscription.unsubscribe();
  log.dispose();
});

test("ConversationManager：撤销 subscribe 权限后不再收到事件；重新授权不复活旧订阅", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const logOld = new EventLog();
  manager.subscribe(access, conversation.conversationId, logOld.listener);
  const gate = deferred<void>();
  provider.enqueue(gatedScript("一", gate, ["二"]));
  const receipt = manager.sendMessage(access, conversation.conversationId, { content: "问" });
  await logOld.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "撤销前 delta"
  );
  const beforeRevoke = logOld.events.length;
  workspace.revoke(access, "subscribe");
  gate.resolve();
  await waitUntil(
    () => manager.getConversation(access, conversation.conversationId).status === "idle",
    "撤销后请求仍应完成"
  );
  assert.equal(logOld.events.length, beforeRevoke);
  assert.equal(manager.getManagerStats(access).subscriptionCount, 0);
  assert.equal(
    manager.getConversation(access, conversation.conversationId).messages[1]?.content,
    "一二"
  );

  workspace.grant(access);
  provider.enqueue(streamScript(["新的回答"]));
  const logNew = new EventLog();
  const subNew = manager.subscribe(access, conversation.conversationId, logNew.listener);
  const second = manager.sendMessage(access, conversation.conversationId, { content: "再问" });
  await logNew.waitForTerminal(second.requestId);
  assert.equal(logOld.events.length, beforeRevoke, "旧订阅不应复活");
  assert.ok(logNew.events.length > 0);
  subNew.unsubscribe();
  logOld.dispose();
  logNew.dispose();
});

test("ConversationManager：maxActiveRequests 上限拒绝新请求且不登记；取消后恢复", async () => {
  const { manager, provider, workspace } = createManagerHarness({ maxActiveRequests: 2 });
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const first = manager.createConversation(access, { role: "assistant" });
  const second = manager.createConversation(access, { role: "assistant" });
  const third = manager.createConversation(access, { role: "assistant" });
  const logFirst = new EventLog();
  const logSecond = new EventLog();
  const logThird = new EventLog();
  manager.subscribe(access, first.conversationId, logFirst.listener);
  manager.subscribe(access, second.conversationId, logSecond.listener);
  manager.subscribe(access, third.conversationId, logThird.listener);
  const gateFirst = deferred<void>();
  const gateSecond = deferred<void>();
  provider.enqueue(gatedScript("1", gateFirst, ["a"]), gatedScript("2", gateSecond, ["b"]));

  const r1 = manager.sendMessage(access, first.conversationId, { content: "q1" });
  await logFirst.waitFor(
    (event) => event.requestId === r1.requestId && event.type === "text-delta",
    "r1 delta"
  );
  const r2 = manager.sendMessage(access, second.conversationId, { content: "q2" });
  await logSecond.waitFor(
    (event) => event.requestId === r2.requestId && event.type === "text-delta",
    "r2 delta"
  );

  expectError(
    () => manager.sendMessage(access, third.conversationId, { content: "q3" }),
    "capacity-exceeded"
  );
  assert.equal(provider.requests.length, 2);
  const rejectedSnapshot = manager.getConversation(access, third.conversationId);
  assert.equal(rejectedSnapshot.messages.length, 0);
  assert.equal(rejectedSnapshot.status, "idle");
  assert.equal(rejectedSnapshot.activeRequest, null);
  assert.equal(manager.getManagerStats(access).activeRequestCount, 2);

  assert.equal(manager.cancelRequest(access, first.conversationId, r1.requestId), true);
  await logFirst.waitForTerminal(r1.requestId);
  provider.enqueue(streamScript(["3"]));
  const r3 = manager.sendMessage(access, third.conversationId, { content: "q3" });
  const terminal3 = await logThird.waitForTerminal(r3.requestId);
  if (terminal3.type !== "completed") throw new Error("取消后应能发送第三个请求");
  assert.equal(terminal3.text, "3");
  assert.equal(manager.getManagerStats(access).activeRequestCount, 1);

  gateFirst.resolve();
  gateSecond.resolve();
  await logSecond.waitForTerminal(r2.requestId);
  await settle();
  assertSeqStrict(logFirst.events);
  assertSeqStrict(logSecond.events);
  assertSeqStrict(logThird.events);
  logFirst.dispose();
  logSecond.dispose();
  logThird.dispose();
});

test("ConversationManager：maxConversations 与每会话订阅上限；释放工作区后容量回收", () => {
  const { manager, workspace } = createManagerHarness({
    maxConversations: 2,
    maxSubscriptionsPerConversation: 2
  });
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const first = manager.createConversation(access, { role: "assistant" });
  manager.createConversation(access, { role: "assistant" });
  expectError(() => manager.createConversation(access, { role: "assistant" }), "capacity-exceeded");

  const sub1 = manager.subscribe(access, first.conversationId, () => undefined);
  manager.subscribe(access, first.conversationId, () => undefined);
  expectError(
    () => manager.subscribe(access, first.conversationId, () => undefined),
    "capacity-exceeded"
  );
  sub1.unsubscribe();
  const sub3 = manager.subscribe(access, first.conversationId, () => undefined);
  sub3.unsubscribe();

  assert.equal(manager.getManagerStats(access).conversationCount, 2);
  assert.equal(manager.releaseWorkspace(access), 2);
  assert.equal(manager.getManagerStats(access).conversationCount, 0);
  assert.equal(manager.getManagerStats(access).subscriptionCount, 0);
  const afterRelease = manager.createConversation(access, { role: "assistant" });
  assert.equal(afterRelease.status, "idle");
});

test("ConversationManager：上下文组装从 manager 生效；非可信资料仅本轮存在；超限显式拒绝", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, {
    role: "assistant",
    title: "context-test",
    trustedContext: {
      systemConstraints: [{ source: "policy", content: "不能执行工具。" }],
      roleDefinition: [{ source: "role-config", content: "你是文本助手。" }]
    }
  });
  const log = new EventLog();
  manager.subscribe(access, conversation.conversationId, log.listener);
  provider.enqueue(streamScript(["第一答"]));
  const first = manager.sendMessage(access, conversation.conversationId, {
    content: "第一问",
    context: {
      workspaceFacts: [{ source: "file:README.md", content: "FACT-UNTRUSTED" }],
      memoryReferences: [{ source: "memory:7", content: "MEM-UNTRUSTED" }]
    }
  });
  await log.waitForTerminal(first.requestId);

  const firstRequest = provider.requests[0]?.request.messages;
  assert.ok(firstRequest !== undefined);
  const firstSystem = firstRequest.find((message) => message.role === "system");
  assert.ok(firstSystem !== undefined);
  assert.ok(firstSystem.content.includes("不能执行工具。"));
  assert.ok(firstSystem.content.includes("你是文本助手。"));
  assert.ok(!firstSystem.content.includes("FACT-UNTRUSTED"));
  assert.ok(!firstSystem.content.includes("MEM-UNTRUSTED"));
  const dataMessage = firstRequest.find(
    (message) => message.role === "user" && message.content.includes("workspaceFacts")
  );
  assert.ok(dataMessage !== undefined);
  assert.ok(dataMessage.content.includes("FACT-UNTRUSTED"));
  assert.ok(dataMessage.content.includes("MEM-UNTRUSTED"));
  assert.equal(firstRequest[firstRequest.length - 1]?.content, "第一问");

  provider.enqueue(streamScript(["第二答"]));
  const second = manager.sendMessage(access, conversation.conversationId, {
    content: "第二问"
  });
  await log.waitForTerminal(second.requestId);
  const secondRequest = provider.requests[1]?.request.messages;
  assert.ok(secondRequest !== undefined);
  assert.ok(!secondRequest.some((message) => message.content.includes("FACT-UNTRUSTED")));
  assert.ok(!secondRequest.some((message) => message.content.includes("MEM-UNTRUSTED")));
  assert.ok(secondRequest.some((message) => message.content === "第一答"));
  const snapshot = manager.getConversation(access, conversation.conversationId);
  assert.deepEqual(snapshot.messages.map((message) => message.content), [
    "第一问",
    "第一答",
    "第二问",
    "第二答"
  ]);
  assert.ok(!JSON.stringify(snapshot).includes("FACT-UNTRUSTED"));

  const tight = createManagerHarness({
    limits: {
      maxMessageChars: 20,
      maxContextChars: 20,
      maxHistoryMessages: 2
    }
  });
  const tightAccess = workspaceAccess("ws-tight", "emp-a");
  tight.workspace.grant(tightAccess);
  const tightConversation = tight.manager.createConversation(tightAccess, {
    role: "assistant"
  });
  const tightLog = new EventLog();
  tight.manager.subscribe(tightAccess, tightConversation.conversationId, tightLog.listener);
  expectError(
    () =>
      tight.manager.sendMessage(tightAccess, tightConversation.conversationId, {
        content: "短输入"
      }),
    "context-limit"
  );
  assert.equal(tight.provider.requests.length, 0);
  assert.equal(tightLog.events.length, 0);
  const tightSnapshot = tight.manager.getConversation(
    tightAccess,
    tightConversation.conversationId
  );
  assert.equal(tightSnapshot.status, "idle");
  assert.deepEqual(tightSnapshot.messages, []);
  assert.equal(tight.manager.getManagerStats(tightAccess).usageRecordCount, 0);
});

test("ConversationManager：非流式选项只产生 started + completed", async () => {
  const { manager, provider, workspace } = createManagerHarness({ stream: false });
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const result = await sendAndWait(
    manager,
    provider,
    access,
    conversation.conversationId,
    { content: "问" },
    completeScript("完整回答", { finishReason: "length", usage: USAGE })
  );
  assert.equal(result.terminal.type, "completed");
  assert.deepEqual(
    result.events.map((event) => event.type),
    ["started", "completed"]
  );
  assert.equal(provider.requests[0]?.request.stream, false);
});

test("ConversationManager：无授权或未知会话之外的 access action 不能读取用量", () => {
  const { manager, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access, ALL_CONVERSATION_ACTIONS.filter((action) => action !== "usage"));
  const conversation = manager.createConversation(access, { role: "assistant" });
  expectError(() => manager.getConversationUsage(access, conversation.conversationId), "access-denied");
  expectError(() => manager.getEmployeeUsage(access), "access-denied");
  expectError(() => manager.getWorkspaceUsage(access), "access-denied");
  expectError(() => manager.getRunUsage(instituteAccess("emp-a")), "access-denied");
  expectError(() => manager.getRequestUsage(access, "anything"), "access-denied");
});
