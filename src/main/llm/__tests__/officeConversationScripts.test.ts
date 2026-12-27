import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMUsage } from "../../../shared/llm";
import { deferred, gatedScript, settle, streamScript, waitUntil } from "./fakes";
import { workspaceAccess } from "./fakeWorkspace";
import {
  chatTarget,
  createRemoteOfficeFixture,
  OfficeChatView
} from "./officeChatTestSupport";

const USAGE_A: LLMUsage = {
  promptTokens: 3,
  completionTokens: 9,
  totalTokens: 12
};
const USAGE_B: LLMUsage = {
  promptTokens: 2,
  completionTokens: 3,
  totalTokens: 5
};

function createTwoLabs() {
  const fixture = createRemoteOfficeFixture();
  const { manager, workspace } = fixture;
  const accessA = workspaceAccess("lab-a", "employee-assistant");
  const accessB = workspaceAccess("lab-b", "employee-assistant");
  workspace.grant(accessA);
  workspace.grant(accessB);
  const convA = manager.createConversation(accessA, { role: "assistant" });
  const convB = manager.createConversation(accessB, { role: "assistant" });
  const targetA = chatTarget(accessA, convA.conversationId);
  const targetB = chatTarget(accessB, convB.conversationId);
  return { ...fixture, accessA, accessB, convA, convB, targetA, targetB };
}

test("共用剧本：同员工 A/B 交错生成，A 断线重连快照含“窗外有”，重放旧增量，A 完成“窗外有竹林”", async () => {
  const f = createTwoLabs();
  const { manager, provider, remotePort, transport, accessA, accessB, convA, convB, targetA, targetB } = f;
  const viewA = new OfficeChatView(remotePort, targetA);
  const viewB = new OfficeChatView(remotePort, targetB);
  await viewA.start();
  await viewB.start();

  const gateA = deferred<void>();
  provider.enqueue(async function* scriptA() {
    yield { type: "text-delta", delta: "窗外" };
    yield { type: "text-delta", delta: "有" };
    await gateA.promise;
    yield { type: "text-delta", delta: "竹林" };
    yield {
      type: "completed",
      text: "窗外有竹林",
      finishReason: "stop",
      usage: USAGE_A,
      model: "deepseek-flash"
    };
  });
  const receiptA = await remotePort.send(targetA, {
    clientMessageId: "script-a-1",
    content: "窗外有什么"
  });
  await viewA.waitFor(() => viewA.partialText === "窗外有", "A 出现在窗外有");

  // Switch the active view to lab B while A continues in the background.
  const activeView = viewB;
  assert.strictEqual(activeView, viewB);
  provider.enqueue(streamScript(["在下雨"], { usage: USAGE_B }));
  const receiptB = await remotePort.send(targetB, {
    clientMessageId: "script-b-1",
    content: "B 天气"
  });
  await viewB.waitFor(
    () => viewB.lastCompleted?.requestId === receiptB.requestId,
    "B 完成在下雨"
  );
  assert.equal(viewB.lastCompleted?.text, "在下雨");
  assert.equal(viewA.activeRequestId, receiptA.requestId);
  assert.equal(viewA.connected, true);

  // A loses only this connection; its manager request keeps running.
  transport.disconnect();
  assert.equal(viewA.connected, false);
  assert.equal(viewA.disconnectCount, 1);
  assert.equal(viewA.partialText, "窗外有");
  assert.equal(provider.requests[0]?.request.signal?.aborted, false);

  transport.reconnect();
  await viewA.start();
  await viewB.start();
  assert.equal(viewA.connected, true);
  assert.equal(viewA.activeRequestId, receiptA.requestId);
  assert.equal(viewA.partialText, "窗外有");
  assert.equal(viewB.connected, true);
  assert.deepEqual(
    viewB.messages.map((message) => message.content),
    ["B 天气", "在下雨"]
  );

  const snapshotAfterReconnect = await remotePort.snapshot(targetA);
  assert.equal(snapshotAfterReconnect.activeRequest?.partialText, "窗外有");
  assert.equal(snapshotAfterReconnect.activeRequest?.requestId, receiptA.requestId);

  // Replay the last old delta after reconnect/snapshot; it must not double text.
  const oldDelta = viewA.receivedEvents.find(
    (event) => event.type === "text-delta" && event.delta === "有"
  );
  if (oldDelta?.type !== "text-delta") throw new Error("应找到旧的“有”增量");
  assert.ok(oldDelta.seq <= viewA.cursor);
  const cursorBeforeReplay = viewA.cursor;
  viewA.replayEvent(oldDelta);
  assert.equal(viewA.cursor, cursorBeforeReplay);
  assert.equal(viewA.partialText, "窗外有");

  gateA.resolve();
  await viewA.waitFor(
    () => viewA.lastCompleted?.requestId === receiptA.requestId,
    "A 重连后恢复并完成"
  );
  assert.equal(viewA.lastCompleted?.text, "窗外有竹林");
  assert.equal(viewA.activeRequestId, null);
  assert.equal(viewA.messages.filter((message) => message.role === "assistant").length, 1);
  assert.equal(
    viewA.messages.filter((message) => message.role === "assistant")[0]?.content,
    "窗外有竹林"
  );

  const finalSnapshotA = await remotePort.snapshot(targetA);
  const finalSnapshotB = await remotePort.snapshot(targetB);
  assert.deepEqual(
    finalSnapshotA.messages.map((message) => message.content),
    ["窗外有什么", "窗外有竹林"]
  );
  assert.deepEqual(
    finalSnapshotB.messages.map((message) => message.content),
    ["B 天气", "在下雨"]
  );
  assert.equal(finalSnapshotA.status, "idle");
  assert.equal(finalSnapshotB.status, "idle");

  assert.equal(provider.requests.length, 2, "两边各只生成一次");
  const requestA = provider.requests[0]?.request.messages.map((m) => m.content).join("\n") ?? "";
  const requestB = provider.requests[1]?.request.messages.map((m) => m.content).join("\n") ?? "";
  assert.ok(requestA.includes("窗外有什么"));
  assert.ok(!requestA.includes("B 天气"));
  assert.ok(requestB.includes("B 天气"));
  assert.ok(!requestB.includes("窗外有什么"));
  assert.ok(!provider.requests.some((entry) => JSON.stringify(entry.request.messages).includes("窗外有竹林")));

  const usageA = manager.getConversationUsage(accessA, convA.conversationId);
  const usageB = manager.getConversationUsage(accessB, convB.conversationId);
  assert.equal(usageA.requests.total, 1);
  assert.equal(usageA.requests.successful, 1);
  assert.deepEqual(usageA.knownUsage, USAGE_A);
  assert.equal(usageB.requests.total, 1);
  assert.equal(usageB.requests.successful, 1);
  assert.deepEqual(usageB.knownUsage, USAGE_B);

  viewA.close();
  viewB.close();
  manager.dispose();
});

test("快照与事件交错：先订阅缓存事件，再按 snapshot.lastSeq 丢弃已覆盖的连续增量", async () => {
  const fixture = createRemoteOfficeFixture({ autoFlush: false });
  const { manager, provider, access, target, remotePort, transport } = fixture;
  const view = new OfficeChatView(remotePort, target);
  const startPromise = view.start();

  assert.equal(transport.flushNext("client-to-server"), true);
  assert.equal(transport.flushNext("server-to-client"), true);
  await waitUntil(
    () => transport.pendingClientToServerCount === 1,
    "view 已排队 snapshot 请求"
  );

  const gate = deferred<void>();
  provider.enqueue(gatedScript("A", gate, ["B"], { usage: USAGE_A }));
  const hostReceipt = manager.sendMessage(access, target.conversationId, {
    content: "host question"
  });
  assert.equal(transport.flushNext("client-to-server"), true);
  // The started event was emitted before the snapshot response; deliver it
  // first, while the view still has no snapshot (it must buffer it).
  assert.equal(transport.flushNext("server-to-client"), true);
  assert.equal(transport.pendingServerToClientCount, 1);
  assert.equal(transport.flushNext("server-to-client"), true);
  await startPromise;

  assert.equal(view.receivedEvents.length, 1);
  assert.equal(view.receivedEvents[0]?.type, "started");
  assert.equal(view.activeRequestId, hostReceipt.requestId);
  assert.equal(view.partialText, "");
  assert.equal(view.cursor, hostReceipt.startedSeq);
  assert.equal(view.contextEpoch, 0);

  transport.setAutoFlush(true);
  await view.waitFor(() => view.partialText === "A", "快照后增量 A 被应用");
  gate.resolve();
  await view.waitFor(
    () => view.lastCompleted?.requestId === hostReceipt.requestId,
    "快照后事件完成"
  );
  assert.equal(view.lastCompleted?.text, "AB");
  const snapshot = await remotePort.snapshot(target);
  assert.deepEqual(snapshot.messages.map((message) => message.content), [
    "host question",
    "AB"
  ]);
  view.close();
  manager.dispose();
});

test("对照：A 取消→重置→旧片段迟到，B 仍正常完成；旧回答不进上下文或账本重复", async () => {
  const f = createTwoLabs();
  const { manager, provider, remotePort, accessA, accessB, convA, convB, targetA, targetB } = f;
  const viewA = new OfficeChatView(remotePort, targetA);
  const viewB = new OfficeChatView(remotePort, targetB);
  await viewA.start();
  await viewB.start();

  const gateOldA = deferred<void>();
  provider.enqueue(gatedScript("旧半截", gateOldA, ["旧迟到"], { usage: USAGE_A }));
  const oldReceipt = await remotePort.send(targetA, {
    clientMessageId: "cancel-reset-a-1",
    content: "旧问题"
  });
  await viewA.waitFor(() => viewA.partialText === "旧半截", "A 旧请求产生半截");
  await remotePort.cancel(targetA, oldReceipt.requestId);
  await viewA.waitFor(
    () => viewA.terminalRequestIds.includes(oldReceipt.requestId),
    "A 取消终态"
  );
  assert.equal(viewA.activeRequestId, null);
  assert.equal(viewA.partialText, "旧半截");
  assert.deepEqual(
    viewA.receivedEvents
      .filter((event) => event.requestId === oldReceipt.requestId)
      .map((event) => event.type),
    ["started", "text-delta", "cancelled"]
  );

  manager.resetConversation(accessA, convA.conversationId);
  await viewA.waitFor(() => viewA.contextEpoch === 1, "A context-reset 切换 epoch");
  assert.deepEqual(viewA.messages, []);
  assert.equal(viewA.partialText, "");
  const oldDelta = viewA.receivedEvents.find(
    (event) => event.type === "text-delta" && event.delta === "旧半截"
  );
  if (oldDelta?.type !== "text-delta") throw new Error("应找到旧增量");
  const cursorBeforeReplay = viewA.cursor;
  viewA.replayEvent(oldDelta);
  assert.equal(viewA.cursor, cursorBeforeReplay);
  assert.equal(viewA.partialText, "");

  provider.enqueue(
    streamScript(["B-ok"], { usage: USAGE_B }),
    streamScript(["A-new"], { usage: USAGE_A })
  );
  const receiptB = await remotePort.send(targetB, {
    clientMessageId: "control-b-1",
    content: "B 问题"
  });
  const receiptNewA = await remotePort.send(targetA, {
    clientMessageId: "cancel-reset-a-2",
    content: "新问题"
  });
  await viewB.waitFor(
    () => viewB.lastCompleted?.requestId === receiptB.requestId,
    "B 正常完成"
  );
  await viewA.waitFor(
    () => viewA.lastCompleted?.requestId === receiptNewA.requestId,
    "A 新请求完成"
  );
  assert.equal(viewB.lastCompleted?.text, "B-ok");
  assert.equal(viewA.lastCompleted?.text, "A-new");
  assert.equal(viewA.contextEpoch, 1);
  assert.equal(receiptNewA.contextEpoch, 1);

  const countBeforeLate = viewA.receivedEvents.length;
  gateOldA.resolve();
  await settle();
  assert.equal(viewA.receivedEvents.length, countBeforeLate, "旧请求迟到不得再产生事件");
  assert.equal(viewA.partialText, "");

  const snapA = await remotePort.snapshot(targetA);
  const snapB = await remotePort.snapshot(targetB);
  assert.deepEqual(snapA.messages.map((message) => message.content), ["新问题", "A-new"]);
  assert.deepEqual(snapB.messages.map((message) => message.content), ["B 问题", "B-ok"]);
  assert.ok(!JSON.stringify(snapA).includes("旧半截"));
  assert.ok(!JSON.stringify(snapA).includes("旧迟到"));
  assert.equal(provider.requests.length, 3);

  const newARequest = provider.requests[2]?.request.messages.map((m) => m.content).join("\n") ?? "";
  assert.ok(newARequest.includes("新问题"));
  assert.ok(!newARequest.includes("旧问题"));
  assert.ok(!newARequest.includes("旧半截"));
  const usageA = manager.getConversationUsage(accessA, convA.conversationId);
  assert.equal(usageA.requests.total, 2);
  assert.equal(usageA.requests.cancelled, 1);
  assert.equal(usageA.requests.successful, 1);
  assert.equal(usageA.requestsWithoutUsage, 1);
  assert.deepEqual(usageA.knownUsage, USAGE_A);
  const usageB = manager.getConversationUsage(accessB, convB.conversationId);
  assert.equal(usageB.requests.total, 1);
  assert.equal(usageB.requests.successful, 1);
  assert.deepEqual(usageB.knownUsage, USAGE_B);

  viewA.close();
  viewB.close();
  manager.dispose();
});
