import assert from "node:assert/strict";
import { test } from "node:test";
import type { LLMUsage } from "../../../shared/llm";
import type { ConversationRequestUsage } from "../../../shared/llmConversation";
import { LLMError } from "../errors";
import { ConversationUsageLedger } from "../usageLedger";
import { deferred, gatedScript, settle, streamScript } from "./fakes";
import { EventLog, createManagerHarness, sendAndWait } from "./managerHelpers";
import { instituteAccess, workspaceAccess } from "./fakeWorkspace";

const USAGE_A: LLMUsage = {
  promptTokens: 10,
  completionTokens: 20,
  totalTokens: 30,
  promptCacheHitTokens: 4,
  promptCacheMissTokens: 6,
  reasoningTokens: 1
};
const USAGE_B: LLMUsage = {
  promptTokens: 5,
  completionTokens: 7,
  totalTokens: 12,
  promptCacheHitTokens: 2,
  promptCacheMissTokens: 3,
  reasoningTokens: 0
};
const USAGE_SUM: LLMUsage = {
  promptTokens: 15,
  completionTokens: 27,
  totalTokens: 42,
  promptCacheHitTokens: 6,
  promptCacheMissTokens: 9,
  reasoningTokens: 1
};

function ledgerRecord(
  requestId: string,
  overrides: Partial<ConversationRequestUsage> = {}
): ConversationRequestUsage {
  return {
    requestId,
    conversationId: "conversation-test",
    scope: { kind: "workspace", workspaceId: "ws-test" },
    employeeId: "employee-test",
    role: "assistant",
    contextEpoch: 0,
    outcome: "completed",
    usage: null,
    usageUnknownReason: "not-reported",
    finishReason: "stop",
    error: null,
    model: "deepseek-flash",
    startedAt: 1,
    finishedAt: 2,
    ...overrides
  };
}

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

test("ConversationUsageLedger：同一 requestId 只记录一次，不覆盖首次结果", () => {
  const ledger = new ConversationUsageLedger();
  assert.equal(
    ledger.record(
      ledgerRecord("r-1", {
        usage: USAGE_A,
        usageUnknownReason: null
      })
    ),
    true
  );
  assert.equal(
    ledger.record(
      ledgerRecord("r-1", {
        usage: USAGE_B,
        usageUnknownReason: null
      })
    ),
    false
  );
  const summary = ledger.summarize();
  assert.equal(summary.requests.total, 1);
  assert.equal(summary.requests.successful, 1);
  assert.equal(summary.requestsWithUsage, 1);
  assert.equal(summary.requestsWithoutUsage, 0);
  assert.equal(summary.usageComplete, true);
  assert.deepEqual(summary.knownUsage, USAGE_A);
  assert.deepEqual(ledger.get("r-1")?.usage, USAGE_A);
});

test("ConversationUsageLedger：缺失 usage 记未知，不算 0；已取消/失败请求计入 unknown", () => {
  const ledger = new ConversationUsageLedger();
  ledger.record(
    ledgerRecord("r-known", {
      usage: {
        promptTokens: 1,
        completionTokens: 2,
        totalTokens: 3
      },
      usageUnknownReason: null
    })
  );
  ledger.record(
    ledgerRecord("r-missing", {
      usage: null,
      usageUnknownReason: "not-reported"
    })
  );
  ledger.record(
    ledgerRecord("r-cancelled", {
      outcome: "cancelled",
      usage: null,
      usageUnknownReason: "request-not-completed",
      finishReason: null
    })
  );
  ledger.record(
    ledgerRecord("r-failed", {
      outcome: "failed",
      usage: null,
      usageUnknownReason: "request-not-completed",
      finishReason: null,
      error: new LLMError("rate-limited").toInfo()
    })
  );

  const summary = ledger.summarize();
  assert.deepEqual(summary.requests, {
    total: 4,
    successful: 2,
    failed: 1,
    cancelled: 1
  });
  assert.equal(summary.requestsWithUsage, 1);
  assert.equal(summary.requestsWithoutUsage, 3);
  assert.equal(summary.usageComplete, false);
  assert.deepEqual(summary.knownUsage, {
    promptTokens: 1,
    completionTokens: 2,
    totalTokens: 3
  });
  assert.equal((summary.knownUsage as unknown as Record<string, unknown>).promptCacheHitTokens, undefined);
  assert.equal(ledger.get("r-cancelled")?.usage, null);
  assert.equal(ledger.get("r-failed")?.usage, null);

  const completeLedger = new ConversationUsageLedger();
  completeLedger.record(
    ledgerRecord("r-complete", {
      usage: USAGE_B,
      usageUnknownReason: null
    })
  );
  const complete = completeLedger.summarize();
  assert.equal(complete.usageComplete, true);
  assert.equal(complete.requestsWithoutUsage, 0);
  assert.deepEqual(complete.knownUsage, USAGE_B);
});

test("ConversationManager：按请求、会话、员工、工作区和运行周期查询用量；缺失 usage 标未知", async () => {
  const { manager, provider, workspace } = createManagerHarness();
  const annaA = workspaceAccess("ws-a", "anna");
  const annaB = workspaceAccess("ws-b", "anna");
  const bobA = workspaceAccess("ws-a", "bob");
  const annaInstitute = instituteAccess("anna");
  const auditor = instituteAccess("auditor");
  for (const access of [annaA, annaB, bobA, annaInstitute, auditor]) {
    workspace.grant(access);
  }

  const conversationA = manager.createConversation(annaA, { role: "assistant" });
  const conversationB = manager.createConversation(annaB, { role: "assistant" });
  const conversationI = manager.createConversation(annaInstitute, { role: "assistant" });
  const conversationBob = manager.createConversation(bobA, { role: "assistant" });
  const emptyConversation = manager.createConversation(annaB, { role: "assistant" });

  const r1 = await sendAndWait(
    manager,
    provider,
    annaA,
    conversationA.conversationId,
    { content: "QUESTION-R1" },
    streamScript(["ANSWER-R1"], { usage: USAGE_A })
  );
  const r2 = await sendAndWait(
    manager,
    provider,
    annaA,
    conversationA.conversationId,
    { content: "QUESTION-R2" },
    streamScript(["ANSWER-R2"])
  );
  const r3 = await sendAndWait(
    manager,
    provider,
    annaB,
    conversationB.conversationId,
    { content: "QUESTION-R3" },
    async function* failure() {
      yield { type: "text-delta", delta: "失败半截" };
      throw new LLMError("rate-limited");
    }
  );
  const r4 = await sendAndWait(
    manager,
    provider,
    annaInstitute,
    conversationI.conversationId,
    { content: "QUESTION-R4" },
    streamScript(["ANSWER-R4"], { usage: USAGE_B })
  );
  assert.equal(r1.terminal.type, "completed");
  assert.equal(r2.terminal.type, "completed");
  assert.equal(r3.terminal.type, "error");
  assert.equal(r4.terminal.type, "completed");

  const bobLog = new EventLog();
  const bobSubscription = manager.subscribe(
    bobA,
    conversationBob.conversationId,
    bobLog.listener
  );
  const gate = deferred<void>();
  provider.enqueue(gatedScript("BOB半截", gate, ["BOB迟到"]));
  const r5 = manager.sendMessage(bobA, conversationBob.conversationId, {
    content: "QUESTION-R5"
  });
  await bobLog.waitFor(
    (event) => event.requestId === r5.requestId && event.type === "text-delta",
    "r5 delta"
  );
  assert.equal(
    manager.cancelRequest(bobA, conversationBob.conversationId, r5.requestId),
    true
  );
  const r5Terminal = await bobLog.waitForTerminal(r5.requestId);
  if (r5Terminal.type !== "cancelled") throw new Error("r5 应 cancelled");
  gate.resolve();
  await settle();
  bobSubscription.unsubscribe();
  bobLog.dispose();

  const q1 = manager.getRequestUsage(annaA, r1.receipt.requestId);
  assert.ok(q1 !== null);
  assert.equal(q1.outcome, "completed");
  assert.deepEqual(q1.usage, USAGE_A);
  assert.equal(q1.usageUnknownReason, null);
  assert.equal(q1.finishReason, "stop");
  assert.equal(q1.error, null);
  assert.equal(q1.employeeId, "anna");
  assert.deepEqual(q1.scope, { kind: "workspace", workspaceId: "ws-a" });
  assert.equal(q1.model, "deepseek-flash");

  const q2 = manager.getRequestUsage(annaA, r2.receipt.requestId);
  assert.ok(q2 !== null);
  assert.equal(q2.outcome, "completed");
  assert.equal(q2.usage, null);
  assert.equal(q2.usageUnknownReason, "not-reported");
  assert.equal(q2.finishReason, "stop");

  const q3 = manager.getRequestUsage(annaB, r3.receipt.requestId);
  assert.ok(q3 !== null);
  assert.equal(q3.outcome, "failed");
  assert.equal(q3.usage, null);
  assert.equal(q3.usageUnknownReason, "request-not-completed");
  assert.equal(q3.error?.code, "rate-limited");
  assert.equal(q3.finishReason, null);
  assert.ok(!JSON.stringify(q3).includes("失败半截"));
  assert.ok(!JSON.stringify(q3).includes("QUESTION-R3"));
  assert.ok(!JSON.stringify(q3).includes("sk-test-memory-not-a-real-key"));

  const q4 = manager.getRequestUsage(annaInstitute, r4.receipt.requestId);
  assert.ok(q4 !== null);
  assert.equal(q4.outcome, "completed");
  assert.deepEqual(q4.usage, USAGE_B);
  assert.equal(q4.usageUnknownReason, null);

  const q5 = manager.getRequestUsage(bobA, r5.requestId);
  assert.ok(q5 !== null);
  assert.equal(q5.outcome, "cancelled");
  assert.equal(q5.usage, null);
  assert.equal(q5.usageUnknownReason, "request-not-completed");
  assert.equal(q5.error, null);
  assert.equal(q5.finishReason, null);

  // Request-level access is employee-bound and scope-bound.
  assert.equal(manager.getRequestUsage(annaA, r4.receipt.requestId), null);
  assert.equal(manager.getRequestUsage(annaA, r5.requestId), null);
  assert.equal(manager.getRequestUsage(annaA, "no-such-request"), null);

  const sumConvA = manager.getConversationUsage(annaA, conversationA.conversationId);
  assert.deepEqual(sumConvA.requests, {
    total: 2,
    successful: 2,
    failed: 0,
    cancelled: 0
  });
  assert.equal(sumConvA.requestsWithUsage, 1);
  assert.equal(sumConvA.requestsWithoutUsage, 1);
  assert.equal(sumConvA.usageComplete, false);
  assert.deepEqual(sumConvA.knownUsage, USAGE_A, "缺失 usage 的请求不得算作 0 并覆盖已知值");

  const sumConvB = manager.getConversationUsage(annaB, conversationB.conversationId);
  assert.deepEqual(sumConvB.requests, {
    total: 1,
    successful: 0,
    failed: 1,
    cancelled: 0
  });
  assert.equal(sumConvB.knownUsage, null);
  assert.equal(sumConvB.requestsWithoutUsage, 1);
  assert.equal(sumConvB.usageComplete, false);

  const sumConvI = manager.getConversationUsage(annaInstitute, conversationI.conversationId);
  assert.deepEqual(sumConvI.requests, {
    total: 1,
    successful: 1,
    failed: 0,
    cancelled: 0
  });
  assert.equal(sumConvI.usageComplete, true);
  assert.deepEqual(sumConvI.knownUsage, USAGE_B);
  assert.deepEqual(
    manager.getConversationUsage(annaInstitute, conversationA.conversationId),
    sumConvA,
    "institute scope 可以读取同一员工跨 workspace 的会话用量"
  );
  assert.deepEqual(
    manager.getRequestUsage(annaInstitute, r1.receipt.requestId),
    q1
  );
  const emptySummary = manager.getConversationUsage(
    annaInstitute,
    emptyConversation.conversationId
  );
  assert.deepEqual(emptySummary.requests, {
    total: 0,
    successful: 0,
    failed: 0,
    cancelled: 0
  });
  assert.equal(emptySummary.knownUsage, null);
  assert.equal(emptySummary.requestsWithoutUsage, 0);
  assert.equal(emptySummary.usageComplete, true);

  expectError(
    () => manager.getConversationUsage(annaA, conversationBob.conversationId),
    "conversation-not-found"
  );
  expectError(
    () => manager.getConversationUsage(annaA, conversationI.conversationId),
    "conversation-not-found"
  );

  const employeeAnnaWorkspace = manager.getEmployeeUsage(annaA);
  assert.deepEqual(employeeAnnaWorkspace.requests, {
    total: 2,
    successful: 2,
    failed: 0,
    cancelled: 0
  });
  assert.equal(employeeAnnaWorkspace.requestsWithUsage, 1);
  assert.equal(employeeAnnaWorkspace.requestsWithoutUsage, 1);
  assert.equal(employeeAnnaWorkspace.usageComplete, false);
  assert.deepEqual(employeeAnnaWorkspace.knownUsage, USAGE_A);

  const employeeAnnaInstitute = manager.getEmployeeUsage(annaInstitute);
  assert.deepEqual(employeeAnnaInstitute.requests, {
    total: 4,
    successful: 3,
    failed: 1,
    cancelled: 0
  });
  assert.equal(employeeAnnaInstitute.requestsWithUsage, 2);
  assert.equal(employeeAnnaInstitute.requestsWithoutUsage, 2);
  assert.equal(employeeAnnaInstitute.usageComplete, false);
  assert.deepEqual(employeeAnnaInstitute.knownUsage, USAGE_SUM);

  const workspaceUsage = manager.getWorkspaceUsage(annaA);
  assert.deepEqual(workspaceUsage.requests, {
    total: 3,
    successful: 2,
    failed: 0,
    cancelled: 1
  });
  assert.equal(workspaceUsage.requestsWithUsage, 1);
  assert.equal(workspaceUsage.requestsWithoutUsage, 2);
  assert.equal(workspaceUsage.usageComplete, false);
  assert.deepEqual(workspaceUsage.knownUsage, USAGE_A);

  const runUsage = manager.getRunUsage(auditor);
  assert.deepEqual(runUsage.requests, {
    total: 5,
    successful: 3,
    failed: 1,
    cancelled: 1
  });
  assert.equal(runUsage.requestsWithUsage, 2);
  assert.equal(runUsage.requestsWithoutUsage, 3);
  assert.equal(runUsage.usageComplete, false);
  assert.deepEqual(runUsage.knownUsage, USAGE_SUM);

  expectError(() => manager.getWorkspaceUsage(annaInstitute), "invalid-request");
  expectError(() => manager.getRunUsage(annaA), "invalid-request");

  // Releasing a workspace drops conversation state, but the process-local
  // usage ledger remains queryable for the current run.
  assert.equal(manager.releaseWorkspace(annaA), 2);
  expectError(() => manager.getConversation(annaA, conversationA.conversationId), "conversation-not-found");
  assert.deepEqual(manager.getRunUsage(auditor), runUsage);
  assert.deepEqual(manager.getWorkspaceUsage(annaA), workspaceUsage);
  const afterReleaseConversation = manager.getConversationUsage(
    annaA,
    conversationA.conversationId
  );
  assert.deepEqual(afterReleaseConversation, sumConvA);
  const afterReleaseRequest = manager.getRequestUsage(annaA, r1.receipt.requestId);
  assert.deepEqual(afterReleaseRequest, q1);

  manager.dispose();
  expectError(() => manager.getRunUsage(auditor), "invalid-request");
  const stats = manager.getManagerStats(annaA);
  assert.equal(stats.usageRecordCount, 0);
  assert.equal(stats.conversationCount, 0);
  assert.equal(stats.queuedEventCount, 0);
});
