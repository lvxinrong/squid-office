import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMUsage } from "../../../shared/llm";
import type { ConversationEvent } from "../../../shared/llmConversation";
import { deferred, gatedScript, settle, streamScript } from "./fakes";
import { instituteAccess, workspaceAccess } from "./fakeWorkspace";
import {
  EventLog,
  VirtualClock,
  createManagerHarness
} from "./managerHelpers";

const ITERATIONS = 120;
const SUCCESS_USAGE: LLMUsage = {
  promptTokens: 1,
  completionTokens: 2,
  totalTokens: 3
};

function assertSeqStrict(events: readonly ConversationEvent[]): void {
  let previous = 0;
  for (const event of events) {
    assert.ok(event.seq > previous, `seq 应严格递增：${previous} -> ${event.seq}`);
    previous = event.seq;
  }
}

test(`生命周期压力（${ITERATIONS} 轮，虚拟时间）：创建/订阅/生成/取消/重置/关闭/释放后无资源残留`, async () => {
  const clock = new VirtualClock(10_000);
  const { manager, provider, workspace } = createManagerHarness({
    now: clock.now,
    maxConversations: 4,
    maxActiveRequests: 2,
    maxSubscriptionsPerConversation: 4
  });
  const accessAA = workspaceAccess("ws-a", "emp-a");
  const accessAB = workspaceAccess("ws-a", "emp-b");
  const accessBA = workspaceAccess("ws-b", "emp-a");
  const accessBB = workspaceAccess("ws-b", "emp-b");
  for (const access of [accessAA, accessAB, accessBA, accessBB]) {
    workspace.grant(access);
  }
  const auditor = instituteAccess("stress-auditor");
  workspace.grant(auditor);
  const accesses = [accessAA, accessAB, accessBA, accessBB];
  const roles = ["assistant", "researcher", "reviewer"] as const;

  let successful = 0;
  let cancelled = 0;
  let accepted = 0;

  for (let index = 0; index < ITERATIONS; index += 1) {
    const access = accesses[index % accesses.length] ?? accessAA;
    const conversation = manager.createConversation(access, {
      role: roles[index % roles.length] ?? "assistant",
      title: `stress-${index}`
    });
    const log = new EventLog();
    const subscription = manager.subscribe(
      access,
      conversation.conversationId,
      log.listener
    );

    const scriptedText = `S${index}`;
    provider.enqueue(streamScript([scriptedText], { usage: SUCCESS_USAGE }));
    const receipt = manager.sendMessage(access, conversation.conversationId, {
      content: `Q-${index}`
    });
    accepted += 1;
    const terminal = await log.waitForTerminal(receipt.requestId);
    if (terminal.type !== "completed") throw new Error("首轮应成功");
    assert.equal(terminal.text, scriptedText);
    successful += 1;
    assert.equal(
      manager.getConversation(access, conversation.conversationId).messages[1]?.content,
      scriptedText
    );

    if (index % 7 === 0) {
      assert.equal(manager.closeConversation(access, conversation.conversationId), true);
    } else if (index % 3 === 0) {
      const gate = deferred<void>();
      provider.enqueue(gatedScript(`C${index}`, gate, ["LATE"]));
      const second = manager.sendMessage(access, conversation.conversationId, {
        content: `QC-${index}`
      });
      accepted += 1;
      await log.waitFor(
        (event) => event.requestId === second.requestId && event.type === "text-delta",
        `stress-${index} 取消前 delta`
      );
      assert.equal(
        manager.cancelRequest(access, conversation.conversationId, second.requestId),
        true
      );
      const secondTerminal = await log.waitForTerminal(second.requestId);
      if (secondTerminal.type !== "cancelled") throw new Error("压力轮次应取消");
      cancelled += 1;
      gate.resolve();
      await settle(2);
    } else if (index % 5 === 0) {
      manager.resetConversation(access, conversation.conversationId);
      const cleared = manager.getConversation(access, conversation.conversationId);
      assert.deepEqual(cleared.messages, []);
      assert.equal(cleared.contextEpoch, 1);
      assert.equal(cleared.status, "idle");
    }

    assertSeqStrict(log.events);
    const beforeRelease = manager.getManagerStats(access);
    assert.equal(beforeRelease.conversationCount, 1);
    assert.equal(beforeRelease.activeRequestCount, 0);
    assert.equal(beforeRelease.streamingConversationCount, 0);
    assert.equal(beforeRelease.queuedEventCount, 0);

    assert.equal(manager.releaseWorkspace(access), 1);
    const afterRelease = manager.getManagerStats(access);
    assert.equal(afterRelease.conversationCount, 0);
    assert.equal(afterRelease.idleConversationCount, 0);
    assert.equal(afterRelease.streamingConversationCount, 0);
    assert.equal(afterRelease.closedConversationCount, 0);
    assert.equal(afterRelease.activeRequestCount, 0);
    assert.equal(afterRelease.subscriptionCount, 0);
    assert.equal(afterRelease.queuedEventCount, 0);
    assert.equal(afterRelease.usageRecordCount, successful + cancelled);

    subscription.unsubscribe();
    log.dispose();
    clock.advance(10);
  }

  assert.equal(provider.requests.length, accepted);
  assert.equal(accepted, successful + cancelled);
  assert.equal(successful, ITERATIONS);

  assert.equal(manager.getManagerStats(accessAA).conversationCount, 0);
  const finalStats = manager.getManagerStats(accessAA);
  assert.equal(finalStats.activeRequestCount, 0);
  assert.equal(finalStats.subscriptionCount, 0);
  assert.equal(finalStats.queuedEventCount, 0);
  assert.equal(finalStats.usageRecordCount, successful + cancelled);

  const runUsage = manager.getRunUsage(auditor);
  assert.deepEqual(runUsage.requests, {
    total: successful + cancelled,
    successful,
    failed: 0,
    cancelled
  });
  assert.equal(runUsage.requestsWithUsage, successful);
  assert.equal(runUsage.requestsWithoutUsage, cancelled);
  assert.equal(runUsage.usageComplete, cancelled === 0);
  assert.equal(runUsage.knownUsage?.totalTokens, successful * 3);

  manager.dispose();
  manager.dispose();
  const afterDispose = manager.getManagerStats(accessAA);
  assert.deepEqual(afterDispose, {
    conversationCount: 0,
    idleConversationCount: 0,
    streamingConversationCount: 0,
    closedConversationCount: 0,
    activeRequestCount: 0,
    subscriptionCount: 0,
    queuedEventCount: 0,
    usageRecordCount: 0
  });
  assert.equal(clock.now(), 10_000 + ITERATIONS * 10);
});
