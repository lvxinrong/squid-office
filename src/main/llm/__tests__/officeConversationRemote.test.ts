import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMUsage } from "../../../shared/llm";
import { OfficeChatError } from "../officeChatPort";
import { RemoteOfficeChatPort } from "../officeConversationRemote";
import { SimulatedChatTransport } from "../officeConversationTransport";
import {
  completeScript,
  deferred,
  gatedScript,
  settle,
  streamScript,
  waitUntil
} from "./fakes";
import { createRemoteOfficeFixture } from "./officeChatTestSupport";
import { EventLog } from "./managerHelpers";

const USAGE: LLMUsage = {
  promptTokens: 5,
  completionTokens: 7,
  totalTokens: 12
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

test("RemoteOfficeChatPort：请求可延迟；快照经传输拷贝，不与 manager 共享可变对象", async () => {
  const fixture = createRemoteOfficeFixture({ autoFlush: false });
  const { remotePort, transport, manager, access, target, conversationId } = fixture;
  let resolved = false;
  const snapshotPromise = remotePort.snapshot(target).then((snapshot) => {
    resolved = true;
    return snapshot;
  });

  await Promise.resolve();
  assert.equal(resolved, false);
  assert.equal(transport.pendingClientToServerCount, 1);
  assert.equal(transport.pendingServerToClientCount, 0);
  assert.equal(transport.flushNext("client-to-server"), true);
  assert.equal(transport.pendingServerToClientCount, 1);
  assert.equal(resolved, false);
  transport.flush();

  const snapshot = await snapshotPromise;
  assert.equal(resolved, true);
  assert.deepEqual(snapshot, manager.getConversation(access, conversationId));
  assert.notStrictEqual(snapshot, manager.getConversation(access, conversationId));

  const mutable = snapshot as unknown as { scope: { workspaceId?: string } };
  mutable.scope.workspaceId = "ws-hacked";
  const serverSnapshot = manager.getConversation(access, conversationId);
  assert.equal(serverSnapshot.scope.kind, "workspace");
  if (serverSnapshot.scope.kind === "workspace") {
    assert.equal(serverSnapshot.scope.workspaceId, "ws-office");
  }
  manager.dispose();
});

test("RemoteOfficeChatPort：流式、重复订阅与释放订阅；会话不被销毁", async () => {
  const fixture = createRemoteOfficeFixture();
  const { manager, provider, access, target, conversationId, remotePort } = fixture;
  const firstLog = new EventLog();
  const secondLog = new EventLog();
  let firstDisconnects = 0;
  let secondDisconnects = 0;
  const firstOff = await remotePort.subscribe(
    target,
    firstLog.listener,
    () => {
      firstDisconnects += 1;
    }
  );
  const secondOff = await remotePort.subscribe(
    target,
    secondLog.listener,
    () => {
      secondDisconnects += 1;
    }
  );
  const initial = await remotePort.snapshot(target);
  assert.equal(initial.status, "idle");

  provider.enqueue(streamScript(["答", "案"], { usage: USAGE }));
  const receipt = await remotePort.send(target, {
    clientMessageId: "remote-1",
    content: "问题"
  });
  const terminal = await firstLog.waitForTerminal(receipt.requestId);
  await secondLog.waitForTerminal(receipt.requestId);
  if (terminal.type !== "completed") throw new Error("应 completed");
  assert.equal(terminal.text, "答案");
  assert.deepEqual(terminal.usage, USAGE);
  assert.deepEqual(firstLog.events.map((event) => event.type), [
    "started",
    "text-delta",
    "text-delta",
    "completed"
  ]);
  assert.deepEqual(secondLog.events, firstLog.events);
  assert.equal(manager.getManagerStats(access).subscriptionCount, 2);

  firstOff();
  firstOff();
  const firstCount = firstLog.events.length;
  provider.enqueue(streamScript(["第二答"]));
  const second = await remotePort.send(target, {
    clientMessageId: "remote-2",
    content: "第二问"
  });
  await secondLog.waitForTerminal(second.requestId);
  await settle();
  assert.equal(firstLog.events.length, firstCount);
  assert.equal(firstDisconnects, 0);
  assert.equal(secondDisconnects, 0);

  secondOff();
  secondOff();
  assert.equal(manager.getManagerStats(access).subscriptionCount, 0);
  provider.enqueue(streamScript(["第三答"]));
  const third = await remotePort.send(target, {
    clientMessageId: "remote-3",
    content: "第三问"
  });
  await waitUntil(
    () =>
      manager.getConversation(access, conversationId).status === "idle" &&
      manager.getConversation(access, conversationId).messages.length === 6,
    "释放全部订阅后第三次发送完成"
  );
  assert.equal(manager.getConversation(access, conversationId).status, "idle");
  assert.deepEqual(
    manager
      .getConversation(access, conversationId)
      .messages.map((message) => message.content),
    ["问题", "答案", "第二问", "第二答", "第三问", "第三答"]
  );
  assert.equal(provider.requests.length, 3);
  assert.ok(third.requestId.length > 0);

  const freshOff = await remotePort.subscribe(target, () => undefined, () => undefined);
  freshOff();
  assert.equal(manager.getManagerStats(access).subscriptionCount, 0);
  manager.dispose();
  firstLog.dispose();
  secondLog.dispose();
});

test("重复投递：重复 subscribe 请求只创建一个 manager 订阅，事件不重复", async () => {
  const fixture = createRemoteOfficeFixture({ autoFlush: false });
  const { manager, provider, access, target, remotePort, transport } = fixture;
  const log = new EventLog();
  const subscribePromise = remotePort.subscribe(
    target,
    log.listener,
    () => undefined
  );
  assert.equal(transport.pendingClientToServerCount, 1);
  assert.equal(transport.duplicateNext("client-to-server"), true);
  assert.equal(transport.pendingClientToServerCount, 2);
  transport.flush();

  const unsubscribe = await subscribePromise;
  assert.equal(manager.getManagerStats(access).subscriptionCount, 1);
  transport.setAutoFlush(true);
  provider.enqueue(streamScript(["答"]));
  const receipt = await remotePort.send(target, {
    clientMessageId: "dup-sub-1",
    content: "问"
  });
  await log.waitForTerminal(receipt.requestId);
  assert.deepEqual(log.events.map((event) => event.type), [
    "started",
    "text-delta",
    "completed"
  ]);
  unsubscribe();
  manager.dispose();
  log.dispose();
});

test("重复投递：重复 send 请求只生成/计量一次，两次回执同一 requestId", async () => {
  const fixture = createRemoteOfficeFixture({ autoFlush: false });
  const { manager, provider, access, target, remotePort, transport } = fixture;
  provider.enqueue(streamScript(["答"], { usage: USAGE }));
  const sendPromise = remotePort.send(target, {
    clientMessageId: "dup-send-1",
    content: "问"
  });
  assert.equal(transport.duplicateNext("client-to-server"), true);
  assert.equal(transport.pendingClientToServerCount, 2);
  transport.flush();
  const receipt = await sendPromise;
  await waitUntil(
    () => manager.getConversation(access, target.conversationId).status === "idle",
    "重复投递后一次回答完成"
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
  assert.deepEqual(
    manager
      .getConversation(access, target.conversationId)
      .messages.map((message) => message.content),
    ["问", "答"]
  );
  assert.ok(receipt.requestId.length > 0);
  manager.dispose();
});

test("单连接断开/重连：onDisconnect 一次、旧订阅不再收到，重新订阅+快照续接", async () => {
  const fixture = createRemoteOfficeFixture();
  const { manager, provider, access, target, remotePort, transport } = fixture;
  const oldLog = new EventLog();
  let disconnected = 0;
  const oldOff = await remotePort.subscribe(target, oldLog.listener, () => {
    disconnected += 1;
  });
  const gate = deferred<void>();
  provider.enqueue(gatedScript("part", gate, ["late"], { usage: USAGE }));
  const receipt = await remotePort.send(target, {
    clientMessageId: "reconnect-1",
    content: "Q"
  });
  await oldLog.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "重连前 delta"
  );

  transport.disconnect();
  assert.equal(disconnected, 1);
  assert.equal(remotePort.isConnected, false);
  oldOff();
  oldOff();
  const oldCount = oldLog.events.length;
  const disconnectedError = await officeError(remotePort.snapshot(target));
  assert.equal(disconnectedError.code, "connection-lost");
  assert.equal(provider.requests[0]?.request.signal?.aborted, false);
  assert.equal(manager.getConversation(access, target.conversationId).status, "streaming");

  transport.reconnect();
  assert.equal(remotePort.isConnected, true);
  const newLog = new EventLog();
  const newOff = await remotePort.subscribe(target, newLog.listener, () => undefined);
  const snapshot = await remotePort.snapshot(target);
  assert.equal(snapshot.status, "streaming");
  assert.equal(snapshot.activeRequest?.partialText, "part");
  assert.equal(snapshot.activeRequest?.requestId, receipt.requestId);

  gate.resolve();
  const terminal = await newLog.waitForTerminal(receipt.requestId);
  if (terminal.type !== "completed") throw new Error("重连后应完成原请求");
  assert.equal(terminal.text, "partlate");
  assert.equal(terminal.usage?.totalTokens, USAGE.totalTokens);
  assert.equal(oldLog.events.length, oldCount, "旧订阅不得收到重连后的完成事件");
  assert.equal(disconnected, 1);
  assert.equal(manager.getConversation(access, target.conversationId).status, "idle");
  newOff();
  manager.dispose();
  oldLog.dispose();
  newLog.dispose();
});

test("管理器独立于单条连接：断一条连接，另一条仍收到事件并看到完成快照", async () => {
  const fixture = createRemoteOfficeFixture();
  const { manager, provider, access, target, service, server, remotePort, transport } = fixture;
  const transport2 = new SimulatedChatTransport();
  server.attach(transport2);
  const remotePort2 = new RemoteOfficeChatPort(transport2);
  const log1 = new EventLog();
  const log2 = new EventLog();
  let disconnected1 = 0;
  let disconnected2 = 0;
  const off1 = await remotePort.subscribe(target, log1.listener, () => {
    disconnected1 += 1;
  });
  const off2 = await remotePort2.subscribe(target, log2.listener, () => {
    disconnected2 += 1;
  });

  const gate = deferred<void>();
  provider.enqueue(gatedScript("part", gate, ["late"], { usage: USAGE }));
  const receipt = await remotePort.send(target, {
    clientMessageId: "multi-connection-1",
    content: "Q"
  });
  await log1.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "连接1 delta"
  );
  await log2.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "连接2 delta"
  );

  transport.disconnect();
  assert.equal(disconnected1, 1);
  assert.equal(disconnected2, 0);
  assert.equal(remotePort.isConnected, false);
  assert.equal(remotePort2.isConnected, true);
  const count1 = log1.events.length;

  gate.resolve();
  const terminal2 = await log2.waitForTerminal(receipt.requestId);
  if (terminal2.type !== "completed") throw new Error("连接2应收到完成");
  assert.equal(terminal2.text, "partlate");
  assert.equal(log1.events.length, count1);
  assert.equal(disconnected2, 0);
  assert.equal(manager.getConversation(access, target.conversationId).status, "idle");
  const snapshot2 = await remotePort2.snapshot(target);
  assert.deepEqual(snapshot2.messages.map((message) => message.content), ["Q", "partlate"]);
  assert.equal(
    manager.getConversationUsage(access, target.conversationId).requests.total,
    1
  );
  assert.ok(service !== undefined);
  off1();
  off2();
  manager.dispose();
  log1.dispose();
  log2.dispose();
});

test("撤权：现有订阅停止收事件；snapshot/subscribe/send 均安全拒绝", async () => {
  const fixture = createRemoteOfficeFixture();
  const { manager, provider, workspace, access, target, remotePort } = fixture;
  const log = new EventLog();
  const off = await remotePort.subscribe(target, log.listener, () => undefined);
  const gate = deferred<void>();
  provider.enqueue(gatedScript("part", gate, ["late"], { usage: USAGE }));
  const receipt = await remotePort.send(target, {
    clientMessageId: "revoke-1",
    content: "Q"
  });
  await log.waitFor(
    (event) => event.requestId === receipt.requestId && event.type === "text-delta",
    "撤权前 delta"
  );

  workspace.revoke(access, "subscribe");
  gate.resolve();
  await waitUntil(
    () => manager.getConversation(access, target.conversationId).status === "idle",
    "撤权后 manager 仍完成"
  );
  await settle();
  const count = log.events.length;
  assert.equal(manager.getManagerStats(access).subscriptionCount, 0);
  assert.equal(
    manager.getConversation(access, target.conversationId).messages[1]?.content,
    "partlate"
  );

  const subscribeError = await officeError(
    remotePort.subscribe(target, () => undefined, () => undefined)
  );
  assert.equal(subscribeError.code, "access-denied");
  assert.equal(log.events.length, count);
  off();

  workspace.revoke(access, "send");
  const sendError = await officeError(
    remotePort.send(target, { clientMessageId: "revoke-2", content: "新问题" })
  );
  assert.equal(sendError.code, "access-denied");
  assert.equal(provider.requests.length, 1);

  workspace.revoke(access, "read");
  const snapshotError = await officeError(remotePort.snapshot(target));
  assert.equal(snapshotError.code, "access-denied");
  manager.dispose();
  log.dispose();
});

test("远端：发送回执丢失后同号重试，不二次生成/计量；同号不同正文冲突", async () => {
  const fixture = createRemoteOfficeFixture({ autoFlush: false });
  const { manager, provider, access, target, conversationId, remotePort, transport } = fixture;
  const gate = deferred<void>();
  provider.enqueue(gatedScript("part", gate, ["late"], { usage: USAGE }));
  const sendPromise = remotePort.send(target, {
    clientMessageId: "lost-receipt-1",
    content: "Q"
  });
  const handled = sendPromise.then(
    () => null,
    (error: unknown): OfficeChatError => {
    assert.ok(error instanceof OfficeChatError);
      return error;
    }
  );

  assert.equal(transport.flushNext("client-to-server"), true);
  assert.equal(transport.dropNext("server-to-client"), true);
  transport.disconnect();
  const sendError = await handled;
  assert.ok(sendError !== null);
  assert.equal(sendError.code, "outcome-unknown");
  assert.equal(provider.requests.length, 1);

  await waitUntil(
    () => manager.getConversation(access, conversationId).activeRequest?.partialText === "part",
    "回执丢失后原请求仍在生成"
  );
  transport.reconnect();
  transport.setAutoFlush(true);
  const log = new EventLog();
  const off = await remotePort.subscribe(target, log.listener, () => undefined);
  const snapshot = await remotePort.snapshot(target);
  assert.equal(snapshot.status, "streaming");
  assert.equal(snapshot.activeRequest?.partialText, "part");
  const recoveredRequestId = snapshot.activeRequest?.requestId;
  assert.ok(recoveredRequestId !== undefined);

  const retried = await remotePort.send(target, {
    clientMessageId: "lost-receipt-1",
    content: "Q"
  });
  assert.equal(retried.requestId, recoveredRequestId);
  assert.equal(provider.requests.length, 1, "同号重试不得再次调用 provider");

  gate.resolve();
  const terminal = await log.waitForTerminal(retried.requestId);
  if (terminal.type !== "completed") throw new Error("重试后原请求应完成");
  assert.equal(terminal.text, "partlate");
  const after = await remotePort.snapshot(target);
  assert.deepEqual(after.messages.map((message) => message.content), ["Q", "partlate"]);
  assert.equal(manager.getConversationUsage(access, conversationId).requests.total, 1);
  assert.equal(manager.getConversationUsage(access, conversationId).requestsWithUsage, 1);
  assert.deepEqual(manager.getConversationUsage(access, conversationId).knownUsage, USAGE);

  const conflict = await officeError(
    remotePort.send(target, { clientMessageId: "lost-receipt-1", content: "另一个问题" })
  );
  assert.equal(conflict.code, "client-message-conflict");
  assert.equal(provider.requests.length, 1);
  off();
  manager.dispose();
  log.dispose();
});

test("远端异步订阅者拒绝被隔离，正常订阅仍收到 started→completed", async () => {
  const fixture = createRemoteOfficeFixture();
  const { manager, provider, target, remotePort } = fixture;
  const originalConsoleError = console.error;
  console.error = () => undefined;
  try {
    const badOff = await remotePort.subscribe(
      target,
      async (event) => {
        if (event.type === "started") {
          await Promise.resolve();
          throw new Error("synthetic remote listener failure");
        }
      },
      () => undefined
    );
    const goodLog = new EventLog();
    const goodOff = await remotePort.subscribe(
      target,
      goodLog.listener,
      () => undefined
    );
    provider.enqueue(completeScript("ok"));
    const receipt = await remotePort.send(target, {
      clientMessageId: "async-listener-1",
      content: "Q"
    });
    await goodLog.waitForTerminal(receipt.requestId);
    assert.deepEqual(goodLog.events.map((event) => event.type), [
      "started",
      "completed"
    ]);
    await settle();
    badOff();
    goodOff();
    goodLog.dispose();
  } finally {
    console.error = originalConsoleError;
  }
  manager.dispose();
});

test("远端：仅撤 send 后，新号/同号同文/同号异文均拒绝；读快照不变，恢复后原回执仍可重试", async () => {
  const fixture = createRemoteOfficeFixture();
  const { manager, provider, workspace, access, target, remotePort } = fixture;
  const input = { clientMessageId: "remote-revoked-send-1", content: "原文" };
  provider.enqueue(streamScript(["答案"], { usage: USAGE }));

  const first = await remotePort.send(target, input);
  await waitUntil(
    () => manager.getConversation(access, target.conversationId).status === "idle",
    "初次回答完成"
  );
  assert.deepEqual(await remotePort.send(target, input), first, "已授权重试返回原回执");
  assert.equal(provider.requests.length, 1);

  workspace.revoke(access, "send");
  const variants = [
    { clientMessageId: "remote-revoked-send-new", content: input.content },
    input,
    { ...input, content: "不同的正文" }
  ];
  for (const variant of variants) {
    const error = await officeError(remotePort.send(target, variant));
    assert.equal(error.code, "access-denied");
    assert.equal(error.retryable, false);
  }

  const snapshot = await remotePort.snapshot(target);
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

  workspace.grant(access, ["send"]);
  assert.deepEqual(await remotePort.send(target, input), first);
  assert.deepEqual(
    (await remotePort.snapshot(target)).messages.map((message) => message.content),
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
