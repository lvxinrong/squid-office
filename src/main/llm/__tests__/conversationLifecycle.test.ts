import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMUsage } from "../../../shared/llm";
import type { ConversationEvent } from "../../../shared/llmConversation";
import { LLMError } from "../errors";
import { deferred, gatedScript, settle } from "./fakes";
import { instituteAccess, workspaceAccess } from "./fakeWorkspace";
import {
  EventLog,
  VirtualClock,
  VirtualScheduler,
  createManagerHarness
} from "./managerHelpers";

function assertSeqStrict(events: readonly ConversationEvent[]): void {
  let previous = 0;
  for (const event of events) {
    assert.ok(event.seq > previous, `seq 应严格递增：${previous} -> ${event.seq}`);
    previous = event.seq;
  }
}

test("不同工作区的并行请求互不干扰；多请求可同时取消，事件只到各自订阅", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const accessA = workspaceAccess("ws-a", "emp-shared");
  const accessB = workspaceAccess("ws-b", "emp-shared");
  workspace.grant(accessA);
  workspace.grant(accessB);
  const conversationA = manager.createConversation(accessA, { role: "assistant" });
  const conversationB = manager.createConversation(accessB, { role: "assistant" });
  const logA = new EventLog();
  const logB = new EventLog();
  const subA = manager.subscribe(accessA, conversationA.conversationId, logA.listener);
  const subB = manager.subscribe(accessB, conversationB.conversationId, logB.listener);

  const gateA = deferred<void>();
  const gateB = deferred<void>();
  provider.enqueue(
    gatedScript("A1", gateA, ["A2"]),
    gatedScript("B1", gateB, ["B2"])
  );
  const receiptA = manager.sendMessage(accessA, conversationA.conversationId, {
    content: "AQ"
  });
  await logA.waitFor(
    (event) => event.requestId === receiptA.requestId && event.type === "text-delta",
    "A delta"
  );
  const receiptB = manager.sendMessage(accessB, conversationB.conversationId, {
    content: "BQ"
  });
  await logB.waitFor(
    (event) => event.requestId === receiptB.requestId && event.type === "text-delta",
    "B delta"
  );

  assert.equal(manager.getConversation(accessA, conversationA.conversationId).status, "streaming");
  assert.equal(manager.getConversation(accessB, conversationB.conversationId).status, "streaming");
  assert.equal(manager.getManagerStats(accessA).activeRequestCount, 2);
  for (const event of logA.events) {
    assert.equal(event.conversationId, conversationA.conversationId);
    assert.deepEqual(event.scope, { kind: "workspace", workspaceId: "ws-a" });
    assert.equal(event.requestId, receiptA.requestId);
  }
  for (const event of logB.events) {
    assert.equal(event.conversationId, conversationB.conversationId);
    assert.deepEqual(event.scope, { kind: "workspace", workspaceId: "ws-b" });
    assert.equal(event.requestId, receiptB.requestId);
  }

  assert.equal(manager.cancelRequest(accessA, conversationA.conversationId, receiptA.requestId), true);
  assert.equal(manager.cancelRequest(accessB, conversationB.conversationId, receiptB.requestId), true);
  const [terminalA, terminalB] = await Promise.all([
    logA.waitForTerminal(receiptA.requestId),
    logB.waitForTerminal(receiptB.requestId)
  ]);
  if (terminalA.type !== "cancelled" || terminalB.type !== "cancelled") {
    throw new Error("两个请求都应被取消");
  }
  assert.equal(terminalA.reason, "requested");
  assert.equal(terminalB.reason, "requested");
  assert.equal(terminalA.partialText, "A1");
  assert.equal(terminalB.partialText, "B1");
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);
  assert.equal(provider.requests[1]?.request.signal?.aborted, true);
  assert.equal(manager.getManagerStats(accessA).activeRequestCount, 0);
  assert.deepEqual(
    manager.getConversation(accessA, conversationA.conversationId).messages.map((m) => m.content),
    ["AQ"]
  );
  assert.deepEqual(
    manager.getConversation(accessB, conversationB.conversationId).messages.map((m) => m.content),
    ["BQ"]
  );
  assertSeqStrict(logA.events);
  assertSeqStrict(logB.events);
  gateA.resolve();
  gateB.resolve();
  await settle();
  subA.unsubscribe();
  subB.unsubscribe();
  logA.dispose();
  logB.dispose();
});

test("重点回放：同员工两工作区交错生成；取消 A 后 B 完成；A 迟到回调不污染 B/新上下文", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const accessA = workspaceAccess("ws-a", "emp-shared");
  const accessB = workspaceAccess("ws-b", "emp-shared");
  const institute = instituteAccess("emp-shared");
  workspace.grant(accessA);
  workspace.grant(accessB);
  workspace.grant(institute);
  const conversationA = manager.createConversation(accessA, { role: "assistant" });
  const conversationB = manager.createConversation(accessB, { role: "assistant" });
  const logA = new EventLog();
  const logB = new EventLog();
  const subA = manager.subscribe(accessA, conversationA.conversationId, logA.listener);
  const subB = manager.subscribe(accessB, conversationB.conversationId, logB.listener);

  const usageB: LLMUsage = {
    promptTokens: 21,
    completionTokens: 34,
    totalTokens: 55,
    promptCacheHitTokens: 5,
    promptCacheMissTokens: 16
  };
  const gateA = deferred<void>();
  const gateB = deferred<void>();
  provider.enqueue(
    gatedScript("A-part", gateA, ["A-late"]),
    gatedScript("B-part", gateB, ["B-late"], { usage: usageB })
  );

  // Interleave the two workspaces while sharing one employee identity.
  const receiptA = manager.sendMessage(accessA, conversationA.conversationId, {
    content: "REPLAY-A-QUESTION"
  });
  await logA.waitFor(
    (event) => event.requestId === receiptA.requestId && event.type === "text-delta",
    "A first delta"
  );
  const receiptB = manager.sendMessage(accessB, conversationB.conversationId, {
    content: "REPLAY-B-QUESTION"
  });
  await logB.waitFor(
    (event) => event.requestId === receiptB.requestId && event.type === "text-delta",
    "B first delta"
  );

  // Cancel A while B keeps generating.
  assert.equal(
    manager.cancelRequest(accessA, conversationA.conversationId, receiptA.requestId),
    true
  );
  const cancelledA = await logA.waitForTerminal(receiptA.requestId);
  if (cancelledA.type !== "cancelled") throw new Error("A 应 cancelled");
  assert.equal(cancelledA.reason, "requested");
  assert.equal(cancelledA.partialText, "A-part");
  assert.equal(provider.requests[0]?.request.signal?.aborted, true);
  assert.equal(provider.requests[1]?.request.signal?.aborted, false);
  assert.equal(manager.getConversation(accessB, conversationB.conversationId).status, "streaming");

  gateB.resolve();
  const completedB = await logB.waitForTerminal(receiptB.requestId);
  if (completedB.type !== "completed") throw new Error("B 应正常完成");
  assert.equal(completedB.text, "B-partB-late");
  assert.deepEqual(completedB.usage, usageB);

  // Let A's provider callback resume only after B has completed.
  const countABeforeLate = logA.events.length;
  gateA.resolve();
  await settle();
  assert.equal(logA.events.length, countABeforeLate, "A 迟到事件不得再发出");
  assert.equal(
    logA.eventsFor(receiptA.requestId).map((event) => event.type).join(","),
    "started,text-delta,cancelled"
  );
  assert.equal(
    logB.eventsFor(receiptB.requestId).map((event) => event.type).join(","),
    "started,text-delta,text-delta,completed"
  );
  assertSeqStrict(logA.events);
  assertSeqStrict(logB.events);
  assert.ok(logA.events.every((event) => event.conversationId === conversationA.conversationId));
  assert.ok(logB.events.every((event) => event.conversationId === conversationB.conversationId));

  // Provider requests: each workspace only sees its own history/question.
  const requestA = provider.requests[0]?.request.messages.map((message) => message.content).join("\n");
  const requestB = provider.requests[1]?.request.messages.map((message) => message.content).join("\n");
  assert.ok(requestA !== undefined && requestB !== undefined);
  assert.ok(requestA.includes("REPLAY-A-QUESTION"));
  assert.ok(!requestA.includes("REPLAY-B-QUESTION"));
  assert.ok(!requestA.includes("B-part"));
  assert.ok(requestB.includes("REPLAY-B-QUESTION"));
  assert.ok(!requestB.includes("REPLAY-A-QUESTION"));
  assert.ok(!requestB.includes("A-part"));

  // Snapshots: A has no partial assistant; B has only its own complete answer.
  const snapshotA = manager.getConversation(accessA, conversationA.conversationId);
  const snapshotB = manager.getConversation(accessB, conversationB.conversationId);
  assert.deepEqual(snapshotA.messages.map((message) => message.content), ["REPLAY-A-QUESTION"]);
  assert.deepEqual(snapshotB.messages.map((message) => message.content), [
    "REPLAY-B-QUESTION",
    "B-partB-late"
  ]);
  assert.equal(snapshotA.status, "idle");
  assert.equal(snapshotB.status, "idle");
  assert.equal(snapshotA.activeRequest, null);
  assert.equal(snapshotB.activeRequest, null);
  assert.equal(snapshotA.contextEpoch, 0);
  assert.equal(snapshotB.contextEpoch, 0);

  // Usage: cancelled A is unknown (not zero); B's usage is known and counted.
  const usageA = manager.getRequestUsage(accessA, receiptA.requestId);
  const usageBRecord = manager.getRequestUsage(accessB, receiptB.requestId);
  assert.ok(usageA !== null && usageBRecord !== null);
  assert.equal(usageA.outcome, "cancelled");
  assert.equal(usageA.usage, null);
  assert.equal(usageA.usageUnknownReason, "request-not-completed");
  assert.equal(usageBRecord.outcome, "completed");
  assert.deepEqual(usageBRecord.usage, usageB);
  assert.equal(usageBRecord.usageUnknownReason, null);

  const workspaceUsageA = manager.getWorkspaceUsage(accessA);
  const workspaceUsageB = manager.getWorkspaceUsage(accessB);
  assert.deepEqual(workspaceUsageA.requests, {
    total: 1,
    successful: 0,
    failed: 0,
    cancelled: 1
  });
  assert.equal(workspaceUsageA.knownUsage, null);
  assert.equal(workspaceUsageA.requestsWithoutUsage, 1);
  assert.equal(workspaceUsageA.usageComplete, false);
  assert.deepEqual(workspaceUsageB.requests, {
    total: 1,
    successful: 1,
    failed: 0,
    cancelled: 0
  });
  assert.deepEqual(workspaceUsageB.knownUsage, usageB);
  assert.equal(workspaceUsageB.requestsWithoutUsage, 0);
  assert.equal(workspaceUsageB.usageComplete, true);

  const employeeUsage = manager.getEmployeeUsage(institute);
  assert.deepEqual(employeeUsage.requests, {
    total: 2,
    successful: 1,
    failed: 0,
    cancelled: 1
  });
  assert.equal(employeeUsage.requestsWithUsage, 1);
  assert.equal(employeeUsage.requestsWithoutUsage, 1);
  assert.equal(employeeUsage.usageComplete, false);
  assert.deepEqual(employeeUsage.knownUsage, usageB);
  const runUsage = manager.getRunUsage(institute);
  assert.deepEqual(runUsage, employeeUsage);

  subA.unsubscribe();
  subB.unsubscribe();
  logA.dispose();
  logB.dispose();
});

test("虚拟时间同一 tick 的超时与完成竞争：只有先到者成为唯一终态", async () => {
  for (const winner of ["timeout", "complete"] as const) {
    const clock = new VirtualClock(1_000);
    const scheduler = new VirtualScheduler(clock);
    const { manager, provider, workspace } = createManagerHarness({ now: clock.now });
    const access = workspaceAccess("ws-a", "emp-a");
    workspace.grant(access);
    const conversation = manager.createConversation(access, { role: "assistant" });
    const log = new EventLog();
    const subscription = manager.subscribe(
      access,
      conversation.conversationId,
      log.listener
    );

    const race = deferred<"timeout" | "complete">();
    provider.enqueue(async function* script() {
      yield { type: "text-delta", delta: "半截" };
      const result = await race.promise;
      if (result === "timeout") throw new LLMError("timeout");
      yield {
        type: "completed",
        text: "半截完成",
        finishReason: "stop",
        usage: null,
        model: "deepseek-flash"
      };
    });
    const receipt = manager.sendMessage(access, conversation.conversationId, {
      content: "问"
    });
    await log.waitFor(
      (event) => event.requestId === receipt.requestId && event.type === "text-delta",
      `${winner} delta`
    );

    if (winner === "timeout") {
      scheduler.schedule(500, () => race.resolve("timeout"));
      scheduler.schedule(500, () => race.resolve("complete"));
    } else {
      scheduler.schedule(500, () => race.resolve("complete"));
      scheduler.schedule(500, () => race.resolve("timeout"));
    }
    assert.equal(scheduler.pendingCount, 2);
    scheduler.advanceBy(500);
    assert.equal(scheduler.pendingCount, 0);
    assert.equal(clock.now(), 1_500);

    const terminal = await log.waitForTerminal(receipt.requestId);
    if (winner === "timeout") {
      if (terminal.type !== "error") throw new Error("timeout 应先到");
      assert.equal(terminal.error.code, "timeout");
      assert.equal(terminal.partialText, "半截");
    } else {
      if (terminal.type !== "completed") throw new Error("completed 应先到");
      assert.equal(terminal.text, "半截完成");
    }
    assert.equal(terminal.at, 1_500);
    assert.equal(terminal.contextEpoch, 0);
    assert.equal(terminal.requestId, receipt.requestId);
    await settle();

    const terminals = log.events.filter(
      (event) =>
        event.requestId === receipt.requestId &&
        (event.type === "completed" ||
          event.type === "cancelled" ||
          event.type === "error")
    );
    assert.equal(terminals.length, 1, "同一请求只能有一个终态事件");
    assertSeqStrict(log.events);
    const snapshot = manager.getConversation(access, conversation.conversationId);
    assert.equal(snapshot.status, "idle");
    assert.equal(snapshot.activeRequest, null);
    assert.equal(manager.getManagerStats(access).activeRequestCount, 0);
    if (winner === "timeout") {
      assert.deepEqual(snapshot.messages.map((message) => message.content), ["问"]);
    } else {
      assert.deepEqual(snapshot.messages.map((message) => message.content), ["问", "半截完成"]);
    }

    subscription.unsubscribe();
    log.dispose();
    manager.dispose();
  }
});

test("请求结束后再取消不改变状态，也不会补发或重复终态", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const log = new EventLog();
  manager.subscribe(access, conversation.conversationId, log.listener);
  provider.enqueue(async function* script() {
    yield { type: "text-delta", delta: "A" };
    yield {
      type: "completed",
      text: "A",
      finishReason: "stop",
      usage: null,
      model: "deepseek-flash"
    };
  });
  const receipt = manager.sendMessage(access, conversation.conversationId, { content: "问" });
  const terminal = await log.waitForTerminal(receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应 completed");
  const count = log.events.length;
  assert.equal(manager.cancelRequest(access, conversation.conversationId, receipt.requestId), false);
  await settle();
  assert.equal(log.events.length, count);
  assert.equal(
    log.events.filter(
      (event) =>
        event.requestId === receipt.requestId &&
        (event.type === "completed" ||
          event.type === "cancelled" ||
          event.type === "error")
    ).length,
    1
  );
  assert.equal(manager.getConversation(access, conversation.conversationId).status, "idle");
  log.dispose();
});

test("重复的 provider 终态/迟到文本被忽略：首批 completed 之后关闭迭代器", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-a", "emp-a");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const log = new EventLog();
  manager.subscribe(access, conversation.conversationId, log.listener);
  let cleaned = false;
  provider.enqueue(async function* duplicateTerminal() {
    try {
      yield { type: "text-delta", delta: "A" };
      yield {
        type: "completed",
        text: "A",
        finishReason: "stop",
        usage: null,
        model: "deepseek-flash"
      };
      // These must never be consumed after the first terminal.
      yield { type: "text-delta", delta: "DUP-LATE" };
      yield {
        type: "completed",
        text: "DUP-LATE",
        finishReason: "stop",
        usage: null,
        model: "deepseek-flash"
      };
    } finally {
      cleaned = true;
    }
  });
  const receipt = manager.sendMessage(access, conversation.conversationId, { content: "问" });
  const terminal = await log.waitForTerminal(receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应 completed");
  assert.equal(terminal.text, "A");
  await settle();
  assert.equal(cleaned, true, "终态之后应关闭 provider 迭代器");
  assert.deepEqual(
    log.events.map((event) => event.type),
    ["started", "text-delta", "completed"]
  );
  assert.equal(
    log.events.filter(
      (event) =>
        event.requestId === receipt.requestId &&
        (event.type === "completed" ||
          event.type === "cancelled" ||
          event.type === "error")
    ).length,
    1
  );
  assert.ok(!log.events.some((event) => event.type === "text-delta" && event.delta === "DUP-LATE"));
  const snapshot = manager.getConversation(access, conversation.conversationId);
  assert.deepEqual(snapshot.messages.map((message) => message.content), ["问", "A"]);
  assert.equal(snapshot.status, "idle");
  log.dispose();
});
