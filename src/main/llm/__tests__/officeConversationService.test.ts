import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMUsage } from "../../../shared/llm";
import { OfficeChatError } from "../officeChatPort";
import { deferred, gatedScript, settle, streamScript, waitUntil } from "./fakes";
import { workspaceAccess } from "./fakeWorkspace";
import {
  chatTarget,
  createLocalOfficeFixture
} from "./officeChatTestSupport";
import { EventLog } from "./managerHelpers";

const USAGE: LLMUsage = {
  promptTokens: 4,
  completionTokens: 6,
  totalTokens: 10
};

async function officeError(promise: Promise<unknown>): Promise<OfficeChatError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof OfficeChatError, "应抛出 OfficeChatError");
    return error;
  }
  throw new Error("期望 Promise 拒绝");
}

test("ManagerChatPort：snapshot/subscribe/send/cancel 基本链路；释放订阅不销毁会话", async () => {
  const fixture = createLocalOfficeFixture();
  const { manager, provider, access, target, port } = fixture;
  const initial = await port.snapshot(target);
  assert.equal(initial.status, "idle");
  assert.deepEqual(initial.messages, []);

  const log = new EventLog();
  const unsubscribe = await port.subscribe(target, log.listener, () => undefined);
  provider.enqueue(streamScript(["你", "好"], { usage: USAGE }));
  const receipt = await port.send(target, { clientMessageId: "m-1", content: "问题" });
  const terminal = await log.waitForTerminal(receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应 completed");
  assert.equal(terminal.text, "你好");
  assert.deepEqual(terminal.usage, USAGE);
  assert.deepEqual(
    log.events.map((event) => event.type),
    ["started", "text-delta", "text-delta", "completed"]
  );

  // Releasing a subscription only removes the manager listener; the
  // conversation has not been destroyed and can still send.
  unsubscribe();
  unsubscribe();
  provider.enqueue(streamScript(["再答"]));
  const second = await port.send(target, { clientMessageId: "m-2", content: "再问" });
  await waitUntil(
    () =>
      manager.getConversation(access, target.conversationId).status === "idle" &&
      manager.getConversation(access, target.conversationId).messages.length === 4,
    "第二次回答完成"
  );
  assert.deepEqual(
    manager.getConversation(access, target.conversationId).messages.map((m) => m.content),
    ["问题", "你好", "再问", "再答"]
  );
  assert.equal(second.requestId === receipt.requestId, false);

  // cancel semantics: resolves void, request ends with a single cancelled terminal.
  const gate = deferred<void>();
  provider.enqueue(gatedScript("半截", gate, ["迟到"]));
  const cancelLog = new EventLog();
  const unsubscribeCancel = await port.subscribe(target, cancelLog.listener, () => undefined);
  const third = await port.send(target, { clientMessageId: "m-3", content: "取消我" });
  await cancelLog.waitFor(
    (event) => event.requestId === third.requestId && event.type === "text-delta",
    "取消前 delta"
  );
  await port.cancel(target, third.requestId);
  const cancelled = await cancelLog.waitForTerminal(third.requestId);
  if (cancelled.type !== "cancelled") throw new Error("应 cancelled");
  assert.equal(cancelled.partialText, "半截");
  gate.resolve();
  await settle();
  const afterCancel = manager.getConversation(access, target.conversationId);
  assert.equal(afterCancel.status, "idle");
  assert.deepEqual(afterCancel.messages.map((m) => m.content), [
    "问题",
    "你好",
    "再问",
    "再答",
    "取消我"
  ]);
  assert.equal(provider.requests.length, 3);
  unsubscribeCancel();
  log.dispose();
  cancelLog.dispose();
  manager.dispose();
});

test("ManagerChatPort：同 clientMessageId 同正文重试返回同一回执，只生成/计量一次；不同正文拒绝", async () => {
  const fixture = createLocalOfficeFixture();
  const { manager, provider, access, target, port } = fixture;
  const log = new EventLog();
  const unsubscribe = await port.subscribe(target, log.listener, () => undefined);
  provider.enqueue(streamScript(["答案"], { usage: USAGE }));

  const first = await port.send(target, { clientMessageId: "same-1", content: "问题" });
  await log.waitForTerminal(first.requestId);
  const second = await port.send(target, { clientMessageId: "same-1", content: "问题" });
  assert.deepEqual(second, first);
  assert.equal(provider.requests.length, 1);
  assert.equal(
    log.events.filter(
      (event) =>
        event.requestId === first.requestId &&
        (event.type === "completed" ||
          event.type === "cancelled" ||
          event.type === "error")
    ).length,
    1
  );
  assert.equal(manager.getConversationUsage(access, target.conversationId).requests.total, 1);
  assert.equal(manager.getConversationUsage(access, target.conversationId).requestsWithUsage, 1);
  assert.deepEqual(
    manager.getConversationUsage(access, target.conversationId).knownUsage,
    USAGE
  );

  const conflict = await officeError(
    port.send(target, { clientMessageId: "same-1", content: "不同的正文" })
  );
  assert.equal(conflict.code, "client-message-conflict");
  assert.equal(conflict.retryable, false);
  assert.equal(provider.requests.length, 1);
  assert.deepEqual(
    manager.getConversation(access, target.conversationId).messages.map((m) => m.content),
    ["问题", "答案"]
  );
  assert.equal(manager.getConversationUsage(access, target.conversationId).requests.total, 1);

  unsubscribe();
  log.dispose();
  manager.dispose();
});

test("clientMessageId 去重只在同一 contextEpoch 内有效；reset 后同号是新上下文发送", async () => {
  const fixture = createLocalOfficeFixture();
  const { manager, provider, access, target, port } = fixture;
  provider.enqueue(streamScript(["第一答"], { usage: USAGE }));
  const first = await port.send(target, { clientMessageId: "epoch-id", content: "第一问" });
  await waitUntil(
    () => manager.getConversation(access, target.conversationId).status === "idle",
    "第一轮完成"
  );
  manager.resetConversation(access, target.conversationId);
  assert.equal((await port.snapshot(target)).contextEpoch, 1);
  assert.deepEqual((await port.snapshot(target)).messages, []);

  provider.enqueue(streamScript(["第二答"], { usage: USAGE }));
  const second = await port.send(target, { clientMessageId: "epoch-id", content: "第一问" });
  assert.notEqual(second.requestId, first.requestId);
  assert.equal(second.contextEpoch, 1);
  await waitUntil(
    () => manager.getConversation(access, target.conversationId).status === "idle",
    "reset 后请求完成"
  );
  const third = await port.send(target, { clientMessageId: "epoch-id", content: "第一问" });
  assert.deepEqual(third, second);
  assert.equal(provider.requests.length, 2);
  assert.deepEqual(
    manager.getConversation(access, target.conversationId).messages.map((m) => m.content),
    ["第一问", "第二答"]
  );
  assert.equal(manager.getConversationUsage(access, target.conversationId).requests.total, 2);
  manager.dispose();
});

test("clientMessageId 去重窗有上限；超过 clientMessageDedupeLimit 的旧号按新发送处理", async () => {
  const fixture = createLocalOfficeFixture({ clientMessageDedupeLimit: 2 });
  const { manager, provider, access, target, port } = fixture;
  const sent: Array<{ requestId: string }> = [];
  for (const id of ["msg-a", "msg-b", "msg-c"]) {
    provider.enqueue(streamScript([`答-${id}`], { usage: USAGE }));
    sent.push(await port.send(target, { clientMessageId: id, content: `问-${id}` }));
    await waitUntil(
      () => manager.getConversation(access, target.conversationId).status === "idle",
      `${id} 完成`
    );
  }
  assert.equal(provider.requests.length, 3);

  provider.enqueue(streamScript(["答-again"], { usage: USAGE }));
  const rejoined = await port.send(target, { clientMessageId: "msg-a", content: "问-msg-a" });
  assert.notEqual(rejoined.requestId, sent[0]?.requestId);
  await waitUntil(
    () => manager.getConversation(access, target.conversationId).status === "idle",
    "旧号重新发送完成"
  );
  assert.equal(provider.requests.length, 4);
  assert.equal(manager.getConversationUsage(access, target.conversationId).requests.total, 4);

  // The still-retained most-recent id is deduplicated.
  const recent = await port.send(target, { clientMessageId: "msg-c", content: "问-msg-c" });
  assert.equal(recent.requestId, sent[2]?.requestId);
  assert.equal(provider.requests.length, 4);
  manager.dispose();
});

test("ManagerChatPort：非法 clientMessageId 拒绝；未授权目标的四项操作均被拒绝", async () => {
  const fixture = createLocalOfficeFixture();
  const { manager, provider, workspace, access, target, port } = fixture;
  for (const badId of ["", "   ", "x".repeat(257)]) {
    const error = await officeError(
      port.send(target, { clientMessageId: badId, content: "内容" })
    );
    assert.equal(error.code, "invalid-client-message-id");
  }
  assert.equal(provider.requests.length, 0);

  const denied = workspaceAccess("ws-office", "emp-other");
  const deniedTarget = chatTarget(denied, target.conversationId);
  assert.equal((await officeError(port.snapshot(deniedTarget))).code, "access-denied");
  assert.equal(
    (await officeError(port.send(deniedTarget, { clientMessageId: "x", content: "x" }))).code,
    "access-denied"
  );
  assert.equal(
    (await officeError(port.subscribe(deniedTarget, () => undefined, () => undefined))).code,
    "access-denied"
  );
  assert.equal(
    (await officeError(port.cancel(deniedTarget, "request"))).code,
    "access-denied"
  );

  // Revoking only the send action does not rely on UI; manager rejects it.
  provider.enqueue(streamScript(["不该出现"]));
  workspace.revoke(access, "send");
  const revokedSend = await officeError(
    port.send(target, { clientMessageId: "after-revoke", content: "问题" })
  );
  assert.equal(revokedSend.code, "access-denied");
  assert.equal(provider.requests.length, 0);
  manager.dispose();
});

test("ManagerChatPort：仅撤 send 后，新号/同号同文/同号异文均拒绝；读快照不变，恢复后原回执仍可重试", async () => {
  const fixture = createLocalOfficeFixture();
  const { manager, provider, workspace, access, target, port } = fixture;
  const input = { clientMessageId: "revoked-send-1", content: "原文" };
  provider.enqueue(streamScript(["答案"], { usage: USAGE }));

  const first = await port.send(target, input);
  await waitUntil(
    () => manager.getConversation(access, target.conversationId).status === "idle",
    "初次回答完成"
  );
  assert.deepEqual(await port.send(target, input), first, "已授权重试返回原回执");
  assert.equal(provider.requests.length, 1);

  workspace.revoke(access, "send");
  const variants = [
    { clientMessageId: "revoked-send-new", content: input.content },
    input,
    { ...input, content: "不同的正文" }
  ];
  for (const variant of variants) {
    const error = await officeError(port.send(target, variant));
    assert.equal(error.code, "access-denied");
    assert.equal(error.retryable, false);
  }

  // read 仍然存在：可读快照，且拒绝的请求没有新增消息或账本。
  const snapshot = await port.snapshot(target);
  assert.equal(snapshot.contextEpoch, first.contextEpoch);
  assert.deepEqual(snapshot.messages.map((message) => message.content), ["原文", "答案"]);
  assert.equal(
    manager.getConversationUsage(access, target.conversationId).requests.total,
    1
  );
  assert.equal(
    manager.getConversationUsage(access, target.conversationId).requestsWithUsage,
    1
  );
  assert.equal(provider.requests.length, 1);

  // 恢复 send 后，同号同正文仍返回先前回执；不重新生成、不再次计量。
  workspace.grant(access, ["send"]);
  assert.deepEqual(await port.send(target, input), first);
  assert.deepEqual(
    (await port.snapshot(target)).messages.map((message) => message.content),
    ["原文", "答案"]
  );
  assert.equal(provider.requests.length, 1);
  assert.equal(
    manager.getConversationUsage(access, target.conversationId).requests.total,
    1
  );
  assert.equal(
    manager.getConversationUsage(access, target.conversationId).requestsWithUsage,
    1
  );
  manager.dispose();
});
