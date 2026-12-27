import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConversationEvent } from "../../../shared/llmConversation";
import { LLMError } from "../errors";
import { deferred, gatedScript, settle } from "./fakes";
import { workspaceAccess } from "./fakeWorkspace";
import { EventLog, createManagerHarness } from "./managerHelpers";

function assertSeqStrict(events: readonly ConversationEvent[]): void {
  let previous = 0;
  for (const event of events) {
    assert.ok(event.seq > previous, `seq 应严格递增：${previous} -> ${event.seq}`);
    previous = event.seq;
  }
}

function expectCode(run: () => unknown, code: string): void {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof LLMError);
    assert.equal(error.code, code);
    return;
  }
  throw new Error(`应抛出 ${code}`);
}

function setup(prefix: string): {
  readonly manager: ReturnType<typeof createManagerHarness>["manager"];
  readonly provider: ReturnType<typeof createManagerHarness>["provider"];
  readonly access: ReturnType<typeof workspaceAccess>;
  readonly conversationId: string;
  readonly log: EventLog;
  readonly unsubscribe: () => void;
  readonly receipt: ReturnType<ReturnType<typeof createManagerHarness>["manager"]["sendMessage"]>;
  readonly gate: ReturnType<typeof deferred<void>>;
  readonly signal: AbortSignal;
} {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess(`ws-${prefix}`, "emp-abort");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const log = new EventLog();
  const subscription = manager.subscribe(access, conversation.conversationId, log.listener);
  const gate = deferred<void>();
  provider.enqueue(gatedScript("part", gate, ["late"]));
  const receipt = manager.sendMessage(access, conversation.conversationId, { content: "Q" });
  const signal = provider.requests[0]?.request.signal;
  assert.ok(signal !== undefined);
  return {
    manager,
    provider,
    access,
    conversationId: conversation.conversationId,
    log,
    unsubscribe: subscription.unsubscribe,
    receipt,
    gate,
    signal
  };
}

test("取消触发 abort 监听器同步关闭：仍交付 cancelled → closed 且账本为 cancelled", async () => {
  const s = setup("close");
  await s.log.waitFor(
    (event) => event.requestId === s.receipt.requestId && event.type === "text-delta",
    "取消前 delta"
  );
  let closeResult: boolean | null = null;
  s.signal.addEventListener(
    "abort",
    () => {
      closeResult = s.manager.closeConversation(s.access, s.conversationId);
    },
    { once: true }
  );

  assert.equal(s.manager.cancelRequest(s.access, s.conversationId, s.receipt.requestId), true);
  assert.equal(closeResult, true);
  assert.deepEqual(s.log.events.map((event) => event.type), [
    "started",
    "text-delta",
    "cancelled",
    "closed"
  ]);
  const requestEvents = s.log.eventsFor(s.receipt.requestId);
  assert.deepEqual(
    requestEvents.map((event) => event.type),
    ["started", "text-delta", "cancelled"]
  );
  const closed = s.log.events[s.log.events.length - 1];
  if (closed?.type !== "closed") throw new Error("应收到 closed");
  assert.equal(closed.reason, "closed");
  assert.equal(s.manager.getRequestUsage(s.access, s.receipt.requestId)?.outcome, "cancelled");
  assert.equal(s.manager.getConversation(s.access, s.conversationId).status, "closed");
  assert.equal(s.manager.getManagerStats(s.access).closedConversationCount, 1);

  s.gate.resolve();
  await settle();
  assert.equal(s.log.events.length, 4);
  assertSeqStrict(s.log.events);
  s.unsubscribe();
  s.manager.dispose();
  s.log.dispose();
});

test("取消触发 abort 监听器同步 dispose：cancelled → closed 仍送达，销毁后所有计数为 0", async () => {
  const s = setup("dispose");
  await s.log.waitFor(
    (event) => event.requestId === s.receipt.requestId && event.type === "text-delta",
    "取消前 delta"
  );
  let disposed = false;
  s.signal.addEventListener(
    "abort",
    () => {
      disposed = true;
      s.manager.dispose();
    },
    { once: true }
  );

  assert.equal(s.manager.cancelRequest(s.access, s.conversationId, s.receipt.requestId), true);
  assert.equal(disposed, true);
  assert.deepEqual(s.log.events.map((event) => event.type), [
    "started",
    "text-delta",
    "cancelled",
    "closed"
  ]);
  const stats = s.manager.getManagerStats(s.access);
  assert.equal(stats.usageRecordCount, 0);
  assert.equal(stats.conversationCount, 0);
  assert.equal(stats.activeRequestCount, 0);
  assert.equal(stats.queuedEventCount, 0);
  assert.equal(stats.subscriptionCount, 0);
  assertSeqStrict(s.log.events);

  s.gate.resolve();
  await settle();
  assert.equal(s.log.events.length, 4);
  const afterLate = s.manager.getManagerStats(s.access);
  assert.equal(afterLate.usageRecordCount, 0);
  assert.equal(afterLate.queuedEventCount, 0);
  s.log.dispose();
});

test("取消触发 abort 监听器同步 releaseWorkspace：cancelled → closed，会话移除但用量保留", async () => {
  const s = setup("release");
  await s.log.waitFor(
    (event) => event.requestId === s.receipt.requestId && event.type === "text-delta",
    "取消前 delta"
  );
  let released = -1;
  s.signal.addEventListener(
    "abort",
    () => {
      released = s.manager.releaseWorkspace(s.access);
    },
    { once: true }
  );

  assert.equal(s.manager.cancelRequest(s.access, s.conversationId, s.receipt.requestId), true);
  assert.equal(released, 1);
  assert.deepEqual(s.log.events.map((event) => event.type), [
    "started",
    "text-delta",
    "cancelled",
    "closed"
  ]);
  const closed = s.log.events[s.log.events.length - 1];
  if (closed?.type !== "closed") throw new Error("应收到 closed");
  assert.equal(closed.reason, "workspace-released");
  expectCode(() => s.manager.getConversation(s.access, s.conversationId), "conversation-not-found");
  assert.equal(s.manager.getRequestUsage(s.access, s.receipt.requestId)?.outcome, "cancelled");
  assert.deepEqual(s.manager.getWorkspaceUsage(s.access).requests, {
    total: 1,
    successful: 0,
    failed: 0,
    cancelled: 1
  });

  s.gate.resolve();
  await settle();
  assert.equal(s.log.events.length, 4);
  assertSeqStrict(s.log.events);
  s.manager.dispose();
  s.log.dispose();
});

test("生成失败触发 abort 监听器同步关闭：先交付 error，再 closed，账本为 failed", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const access = workspaceAccess("ws-failure", "emp-abort");
  workspace.grant(access);
  const conversation = manager.createConversation(access, { role: "assistant" });
  const log = new EventLog();
  manager.subscribe(access, conversation.conversationId, log.listener);
  const gate = deferred<void>();
  provider.enqueue(async function* failing() {
    yield { type: "text-delta", delta: "part" };
    await gate.promise;
    throw new Error("synthetic failure");
  });
  const receipt = manager.sendMessage(access, conversation.conversationId, { content: "Q" });
  await log.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "失败前 delta"
  );
  const signal = provider.requests[0]?.request.signal;
  assert.ok(signal !== undefined);
  let closeResult: boolean | null = null;
  signal.addEventListener(
    "abort",
    () => {
      closeResult = manager.closeConversation(access, conversation.conversationId);
    },
    { once: true }
  );

  gate.resolve();
  const errorEvent = await log.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "error",
    "failure error"
  );
  if (errorEvent.type !== "error") throw new Error("应收到 error");
  await settle();
  assert.equal(closeResult, true);
  assert.deepEqual(log.events.map((event) => event.type), [
    "started",
    "text-delta",
    "error",
    "closed"
  ]);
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
  assert.equal(manager.getRequestUsage(access, receipt.requestId)?.outcome, "failed");
  assert.equal(manager.getRequestUsage(access, receipt.requestId)?.error?.code, "unknown-error");
  assert.equal(manager.getConversation(access, conversation.conversationId).status, "closed");
  assertSeqStrict(log.events);

  manager.dispose();
  log.dispose();
});

test("对照：cancelRequest 返回后再关闭，cancelled 已先送达（普通取消路径不变）", async () => {
  const s = setup("control");
  await s.log.waitFor(
    (event) => event.requestId === s.receipt.requestId && event.type === "text-delta",
    "取消前 delta"
  );
  assert.equal(s.manager.cancelRequest(s.access, s.conversationId, s.receipt.requestId), true);
  assert.deepEqual(s.log.events.map((event) => event.type), [
    "started",
    "text-delta",
    "cancelled"
  ]);
  assert.equal(s.manager.closeConversation(s.access, s.conversationId), true);
  assert.deepEqual(s.log.events.map((event) => event.type), [
    "started",
    "text-delta",
    "cancelled",
    "closed"
  ]);

  s.gate.resolve();
  await settle();
  assert.equal(s.log.events.length, 4);
  s.manager.dispose();
  s.log.dispose();
});
