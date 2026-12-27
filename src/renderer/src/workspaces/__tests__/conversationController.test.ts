import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type {
  Workspace,
  WorkspaceBridge,
  WorkspaceConfirmation,
  WorkspaceImportScope,
  WorkspaceOperationReceipt,
  WorkspaceRestoreResult
} from "../../../../shared/workspace";
import { WORKSPACE_CONFIRMATION_TTL_MS } from "../../../../shared/workspace";
import { WorkspaceConversationController } from "../conversationController";

class FakeGateway implements WorkspaceBridge {
  readonly workspaces: Workspace[] = [];
  readonly pending = new Map<string, WorkspaceConfirmation>();
  readonly completed = new Map<string, WorkspaceOperationReceipt>();
  activeWorkspace: Workspace | null = null;
  confirmCalls = 0;
  createCalls = 0;
  restoreError: WorkspaceRestoreResult["error"] = null;
  importFailure: "cancelled" | "error" | null = null;

  private workspaceOf(confirmation: WorkspaceConfirmation): Workspace {
    return {
      workspaceId: confirmation.workspaceId,
      displayName: confirmation.displayName,
      createdAt: 1,
      lastAccessedAt: 1,
      status: "ready",
      sourceType: confirmation.operation === "create-workspace" ? "created" : "directory",
      baseline: {
        kind: confirmation.operation === "create-workspace" ? "empty" : "snapshot",
        reference: null,
        fingerprint: confirmation.fingerprint
      },
      laboratory: {
        laboratoryId: `lab-${confirmation.workspaceId.slice(3)}`,
        workspaceId: confirmation.workspaceId
      },
      storageVersion: 1,
      projectDirectory: "project",
      isOpen: true
    };
  }

  private confirmationOf(
    operation: WorkspaceConfirmation["operation"],
    displayName: string,
    scope: WorkspaceImportScope | null
  ): WorkspaceConfirmation {
    const workspaceId = `ws-${randomUUID()}`;
    const confirmationId = `confirm-${randomUUID()}`;
    return {
      confirmationId,
      operation,
      workspaceId,
      displayName,
      storageLocation: `/tmp/${workspaceId}/project`,
      scope,
      summary: `项目「${displayName}」，范围 ${scope ?? "empty"}。`,
      fingerprint: `fingerprint-${confirmationId}`,
      expiresAt: 1_000_000 + WORKSPACE_CONFIRMATION_TTL_MS,
      permissions: { network: false, execute: false, sourceWrite: false },
      inventory: null
    };
  }

  private failure(code: WorkspaceOperationReceipt["code"], message: string): WorkspaceOperationReceipt {
    return { ok: false, code, message, confirmation: null, workspace: null };
  }

  async prepareCreate(input: { displayName: string }): Promise<WorkspaceOperationReceipt> {
    const displayName = input.displayName.trim();
    if (!displayName || displayName.includes("/") || displayName.includes("\\")) {
      return this.failure("invalid-input", "名称无效");
    }
    const confirmation = this.confirmationOf("create-workspace", displayName, null);
    this.pending.set(confirmation.confirmationId, confirmation);
    return {
      ok: true,
      code: "success",
      message: "请确认",
      confirmation,
      workspace: null
    };
  }

  async updateCreateName(input: {
    confirmationId: string;
    displayName: string;
  }): Promise<WorkspaceOperationReceipt> {
    const previous = this.pending.get(input.confirmationId);
    if (!previous) return this.failure("confirmation-not-found", "已失效");
    this.pending.delete(input.confirmationId);
    const confirmation = this.confirmationOf("create-workspace", input.displayName.trim(), null);
    this.pending.set(confirmation.confirmationId, confirmation);
    return { ok: true, code: "success", message: "名称已修改", confirmation, workspace: null };
  }

  async prepareImport(input: { scope: WorkspaceImportScope }): Promise<WorkspaceOperationReceipt> {
    for (const [id, pending] of this.pending) {
      if (pending.operation === "import-workspace") {
        this.pending.delete(id);
      }
    }
    if (this.importFailure === "cancelled") {
      return {
        ok: true,
        code: "cancelled",
        message: "已取消目录选择",
        confirmation: null,
        workspace: null
      };
    }
    if (this.importFailure === "error") {
      return this.failure("import-failed", "模拟盘点失败");
    }
    const base = this.confirmationOf("import-workspace", "sample-repo", input.scope);
    const confirmation = {
      ...base,
      inventory: {
        scope: input.scope,
        sourceType: "directory" as const,
        sourceName: "sample-repo",
        repositoryPrefix: "",
        hasGitRepository: true,
        hasCommits: true,
        baseCommit: "abc123",
        files: [
          { path: "note.txt", size: 4, sha256: "saved", changes: ["unstaged" as const] },
          { path: "drafts/local.txt", size: 10, sha256: "local", changes: ["untracked" as const] }
        ],
        fileCount: 2,
        totalBytes: 14,
        stagedCount: 0,
        unstagedCount: 1,
        untrackedCount: 1,
        skipped: [{ path: ".env", reason: "sensitive" as const }],
        fingerprint: base.fingerprint
      }
    };
    this.pending.set(confirmation.confirmationId, confirmation);
    return {
      ok: true,
      code: "success",
      message: "请确认导入",
      confirmation,
      workspace: null
    };
  }

  async confirmOperation(input: { confirmationId: string }): Promise<WorkspaceOperationReceipt> {
    this.confirmCalls += 1;
    const completed = this.completed.get(input.confirmationId);
    if (completed) return completed;
    const confirmation = this.pending.get(input.confirmationId);
    if (!confirmation) return this.failure("confirmation-not-found", "确认不存在");
    this.pending.delete(input.confirmationId);
    const previous = this.activeWorkspace;
    if (previous) {
      const index = this.workspaces.findIndex(
        (workspace) => workspace.workspaceId === previous.workspaceId
      );
      if (index >= 0) this.workspaces[index] = { ...previous, isOpen: false };
    }
    const workspace = this.workspaceOf(confirmation);
    this.workspaces.unshift(workspace);
    this.activeWorkspace = workspace;
    this.createCalls += 1;
    const receipt: WorkspaceOperationReceipt = {
      ok: true,
      code: "success",
      message: `实验室「${workspace.displayName}」已就绪`,
      confirmation: null,
      workspace
    };
    this.completed.set(input.confirmationId, receipt);
    return receipt;
  }

  async cancelOperation(input: { confirmationId: string }): Promise<WorkspaceOperationReceipt> {
    this.pending.delete(input.confirmationId);
    return {
      ok: true,
      code: "cancelled",
      message: "已取消，未写入内容",
      confirmation: null,
      workspace: null
    };
  }

  async listWorkspaces(): Promise<readonly Workspace[]> {
    return this.workspaces;
  }

  async openWorkspace(input: { workspaceId: string }): Promise<WorkspaceOperationReceipt> {
    const workspace = this.workspaces.find((item) => item.workspaceId === input.workspaceId);
    if (!workspace) return this.failure("workspace-not-found", "没有找到");
    for (let index = 0; index < this.workspaces.length; index += 1) {
      const current = this.workspaces[index];
      if (current) this.workspaces[index] = { ...current, isOpen: current.workspaceId === input.workspaceId };
    }
    this.activeWorkspace = { ...workspace, isOpen: true };
    return {
      ok: true,
      code: "success",
      message: `已切换到「${workspace.displayName}」`,
      confirmation: null,
      workspace: this.activeWorkspace
    };
  }

  async restoreWorkspaces(): Promise<WorkspaceRestoreResult> {
    return {
      workspaces: this.workspaces,
      activeWorkspace: this.activeWorkspace,
      error: this.restoreError
    };
  }
}

function controllerWith(gateway: FakeGateway, now = () => 1_000_000): WorkspaceConversationController {
  return new WorkspaceConversationController({ gateway, now });
}

test("主对话创建：先复述，明确确认后才返回真实工作区回执", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("帮我创建一个 K 线大模型实验室");
  assert.ok(controller.getSnapshot().pending);
  assert.equal(gateway.workspaces.length, 0);
  await controller.sendMessage("确认创建");
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "K 线大模型实验室");
  assert.ok(controller.getSnapshot().messages.some((message) => message.origin === "workspace-receipt"));
  assert.equal(gateway.createCalls, 1);
});

test("创建取消与修改名称：旧确认失效，新确认才执行", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("创建取消实验室");
  await controller.sendMessage("取消");
  assert.equal(controller.getSnapshot().pending, null);
  assert.equal(gateway.workspaces.length, 0);

  await controller.sendMessage("创建旧名称实验室");
  const oldPending = controller.getSnapshot().pending;
  assert.ok(oldPending);
  await controller.sendMessage("把名称改成 新名称实验室");
  const pending = controller.getSnapshot().pending;
  assert.ok(pending);
  assert.notEqual(pending.confirmationId, oldPending.confirmationId);
  assert.equal(
    (await gateway.confirmOperation({ confirmationId: oldPending.confirmationId })).code,
    "confirmation-not-found"
  );
  await controller.sendMessage("确认创建");
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "新名称实验室");
});

test("多个待确认请求与模糊答复不会误执行", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("创建第一间实验室");
  const first = controller.getSnapshot().pending;
  await controller.sendMessage("创建第二间实验室");
  assert.equal(controller.getSnapshot().pending?.confirmationId, first?.confirmationId);
  await controller.sendMessage("好的，你看着办");
  assert.equal(gateway.workspaces.length, 0);
  await controller.sendMessage("确认创建");
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "第一间实验室");
});

test("过期确认不执行，重复并发发送只消费一次", async () => {
  const gateway = new FakeGateway();
  let now = 1_000_000;
  const controller = controllerWith(gateway, () => now);
  await controller.restore();
  await controller.sendMessage("创建并发实验室");
  const pending = controller.getSnapshot().pending;
  const accepted = await Promise.all([
    controller.sendMessage("确认创建"),
    controller.sendMessage("确认创建")
  ]);
  assert.deepEqual(accepted, [true, false]);
  assert.equal(gateway.createCalls, 1);
  assert.equal(gateway.confirmCalls, 1);
  const duplicate = await gateway.confirmOperation({
    confirmationId: pending!.confirmationId
  });
  assert.equal(duplicate.workspace?.displayName, "并发实验室");
  assert.equal(gateway.createCalls, 1);

  await controller.sendMessage("创建过期实验室");
  now += WORKSPACE_CONFIRMATION_TTL_MS;
  await controller.sendMessage("确认创建");
  assert.equal(controller.getSnapshot().pending, null);
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "并发实验室");
});

test("导入确认区分已提交与包含本地内容的范围", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("导入一个项目，包含本地内容");
  assert.equal(controller.getSnapshot().pending?.scope, "working-tree");
  await controller.sendMessage("确认导入");
  assert.equal(controller.getSnapshot().activeWorkspace?.sourceType, "directory");
  assert.equal(controller.getSnapshot().pending, null);

  await controller.sendMessage("仅导入已提交版本的项目");
  assert.equal(controller.getSnapshot().pending?.scope, "committed");
});

test("实验室列表、切换与消息上下文按 workspaceId 隔离", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("创建A 实验室");
  await controller.sendMessage("确认创建");
  const a = controller.getSnapshot().activeWorkspace!;
  await controller.sendMessage("创建B 实验室");
  await controller.sendMessage("确认创建");
  const b = controller.getSnapshot().activeWorkspace!;
  assert.notEqual(a.workspaceId, b.workspaceId);

  await controller.sendMessage("有哪些实验室");
  assert.ok(controller.getSnapshot().messages.at(-1)?.body.includes("A 实验室"));
  assert.ok(controller.getSnapshot().messages.at(-1)?.body.includes("B 实验室"));
  await controller.sendMessage("切换到A 实验室");
  assert.equal(controller.getSnapshot().activeWorkspace?.workspaceId, a.workspaceId);
  assert.ok(controller.getSnapshot().messages.every((message) => message.threadId === `workspace-${a.workspaceId}`));
  assert.ok(controller.getSnapshot().messages.some((message) => message.origin === "workspace-receipt"));
  assert.equal(controller.getSnapshot().workspaces.filter((workspace) => workspace.isOpen).length, 1);
});

test("非法名称、无目标打开与无待取消操作都不会改变项目", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("创建../越界实验室");
  assert.equal(gateway.workspaces.length, 0);
  await controller.sendMessage("打开不存在的实验室");
  assert.ok(controller.getSnapshot().messages.at(-1)?.body.includes("没有找到"));
  await controller.sendMessage("取消");
  assert.equal(controller.getSnapshot().activeWorkspace, null);
  assert.equal(gateway.createCalls, 0);
});

test("恢复已有实验室与损坏恢复都给出真实状态", async () => {
  const gateway = new FakeGateway();
  const pending = await gateway.prepareCreate({ displayName: "恢复实验室" });
  await gateway.confirmOperation({ confirmationId: pending.confirmation!.confirmationId });
  const controller = controllerWith(gateway);
  await controller.restore();
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "恢复实验室");
  assert.equal(controller.getSnapshot().restored, true);
  assert.ok(controller.getSnapshot().messages.some((message) => message.threadId.startsWith("workspace-ws-")));

  const corruptGateway = new FakeGateway();
  corruptGateway.restoreError = {
    code: "storage-corrupt",
    message: "数据损坏，未自动恢复"
  };
  const corrupt = controllerWith(corruptGateway);
  await corrupt.restore();
  assert.equal(corrupt.getSnapshot().activeWorkspace, null);
  assert.ok(corrupt.getSnapshot().messages.at(-1)?.body.includes("数据损坏"));
  assert.equal(corrupt.getSnapshot().messages.at(-1)?.origin, "workspace-receipt");
});

for (const [intent, wrong] of [
  ["导入项目", "确认创建"],
  ["新建甲实验室", "确认导入"]
] as const) {
  test(`${intent} 不能由 ${wrong} 放行`, async () => {
    const gateway = new FakeGateway();
    const controller = controllerWith(gateway);
    await controller.restore();
    await controller.sendMessage(intent);
    assert.ok(controller.getSnapshot().pending);
    await controller.sendMessage(wrong);
    assert.equal(gateway.workspaces.length, 0);
    assert.equal(gateway.createCalls, 0);
  });
}

test("待确认期间修改导入范围会重新盘点且旧确认失效", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("导入项目，包含本地改动");
  const old = controller.getSnapshot().pending;
  assert.equal(old?.scope, "working-tree");
  await controller.sendMessage("改成只导入已提交版本");
  assert.equal(controller.getSnapshot().pending?.scope, "committed");
  assert.notEqual(controller.getSnapshot().pending?.confirmationId, old?.confirmationId);
  assert.equal(
    (await gateway.confirmOperation({ confirmationId: old!.confirmationId })).code,
    "confirmation-not-found"
  );
});

test("明确不要本地改动时不会扩大导入范围", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("导入项目，只要已提交版本，不包含本地改动");
  assert.equal(controller.getSnapshot().pending?.scope, "committed");
});

test("否定或不确定的打开表达不改变当前实验室", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  for (const text of ["新建甲实验室", "确认创建", "新建乙实验室", "确认创建"]) {
    await controller.sendMessage(text);
  }
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "乙实验室");
  await controller.sendMessage("不要打开甲实验室");
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "乙实验室");
  await controller.sendMessage("要不要打开甲实验室呢？");
  assert.equal(controller.getSnapshot().activeWorkspace?.displayName, "乙实验室");
});

test("导入后可用普通目录名重新打开，同名时列出可区分的 workspaceId", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  for (const text of ["导入项目", "确认导入"]) {
    await controller.sendMessage(text);
  }
  const imported = controller.getSnapshot().activeWorkspace;
  assert.ok(imported);
  for (const text of ["新建乙实验室", "确认创建", "有哪些实验室"]) {
    await controller.sendMessage(text);
  }
  await controller.sendMessage(`打开 ${imported.displayName}`);
  assert.equal(controller.getSnapshot().activeWorkspace?.workspaceId, imported.workspaceId);

  for (const text of ["新建同名实验室", "确认创建", "新建同名实验室", "确认创建"]) {
    await controller.sendMessage(text);
  }
  const before = controller.getSnapshot().workspaces
    .filter((workspace) => workspace.displayName === "同名实验室")
    .map((workspace) => workspace.workspaceId);
  await controller.sendMessage("打开同名实验室");
  const text = controller.getSnapshot().messages.at(-1)?.body ?? "";
  assert.ok(text.includes("workspaceId"));
  for (const id of before) assert.ok(text.includes(id));
});

for (const mode of ["cancelled", "error"] as const) {
  test(`范围重选 ${mode} 后旧确认不能执行`, async () => {
    const gateway = new FakeGateway();
    const controller = controllerWith(gateway);
    await controller.restore();
    await controller.sendMessage("导入项目，包含本地改动");
    const old = controller.getSnapshot().pending;
    gateway.importFailure = mode;
    await controller.sendMessage("改成只导入已提交版本");
    assert.equal(controller.getSnapshot().pending, null);
    assert.equal(
      (await gateway.confirmOperation({ confirmationId: old!.confirmationId })).code,
      "confirmation-not-found"
    );
    assert.equal(gateway.workspaces.length, 0);
  });
}

test("确认前展示来源和纳入/排除清单，并支持继续查看", async () => {
  const gateway = new FakeGateway();
  const controller = controllerWith(gateway);
  await controller.restore();
  await controller.sendMessage("导入项目，包含本地改动");
  const preview = controller.getSnapshot().messages.at(-1)?.body ?? "";
  assert.ok(preview.includes("sample-repo"));
  assert.ok(preview.includes("note.txt"));
  assert.ok(preview.includes(".env"));
  await controller.sendMessage("查看纳入清单");
  assert.ok(controller.getSnapshot().messages.at(-1)?.body.includes("drafts/local.txt"));
  await controller.sendMessage("查看排除清单");
  assert.ok(controller.getSnapshot().messages.at(-1)?.body.includes(".env"));
  await controller.sendMessage("继续查看清单");
  assert.ok(controller.getSnapshot().messages.at(-1)?.body.includes("最后一页"));
});
