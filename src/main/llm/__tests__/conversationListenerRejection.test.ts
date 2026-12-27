import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

test("异步订阅者拒绝：严格未处理拒绝模式下隔离，正常监听器仍收到 started → completed", () => {
  const managerHelpers = JSON.stringify(join(__dirname, "managerHelpers.js"));
  const fakes = JSON.stringify(join(__dirname, "fakes.js"));
  const fakeWorkspace = JSON.stringify(join(__dirname, "fakeWorkspace.js"));
  const script = [
    "const assert = require('node:assert/strict');",
    `const { createManagerHarness } = require(${managerHelpers});`,
    `const { completeScript } = require(${fakes});`,
    `const { workspaceAccess } = require(${fakeWorkspace});`,
    "const { manager, provider, workspace } = createManagerHarness();",
    "const access = workspaceAccess('ws-strict', 'emp-strict');",
    "workspace.grant(access);",
    "const conversation = manager.createConversation(access, { role: 'assistant' });",
    "manager.subscribe(access, conversation.conversationId, async (event) => {",
    "  if (event.type === 'started') {",
    "    await Promise.resolve();",
    "    throw new Error('synthetic listener failure');",
    "  }",
    "});",
    "const seen = [];",
    "manager.subscribe(access, conversation.conversationId, (event) => seen.push(event.type));",
    "provider.enqueue(completeScript('ok'));",
    "manager.sendMessage(access, conversation.conversationId, { content: 'Q' });",
    "setImmediate(() => {",
    "  assert.deepEqual(seen, ['started', 'completed']);",
    "  console.log(JSON.stringify(seen));",
    "  manager.dispose();",
    "});"
  ].join("\n");

  const result = spawnSync(
    process.execPath,
    ["--unhandled-rejections=strict", "-e", script],
    { encoding: "utf8", timeout: 5_000 }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), JSON.stringify(["started", "completed"]));
  assert.ok(
    !result.stderr.includes("synthetic listener failure"),
    "监听器异常日志不得包含异常详情"
  );
});
