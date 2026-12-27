import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { WORKSPACE_CONFIRMATION_TTL_MS } from "../../../shared/workspace";
import type {
  WorkspaceConfirmation,
  WorkspaceOperationReceipt
} from "../../../shared/workspace";
import { isTrustedWorkspaceSender, registerWorkspaceIpc } from "../workspaceIpc";
import { WorkspaceService, type WorkspaceServiceOptions } from "../workspaceService";
import { defaultWorkspaceFileCopier } from "../workspaceFiles";
import { WorkspaceError } from "../workspaceErrors";
import { WorkspaceStore } from "../workspaceStore";

const temporaryRoots: string[] = [];
const services: WorkspaceService[] = [];

function root(): string {
  const value = mkdtempSync(join(tmpdir(), "squid-workspace-test-"));
  temporaryRoots.push(value);
  return value;
}

function write(rootPath: string, relativePath: string, content: string): void {
  const file = join(rootPath, ...relativePath.split("/"));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function git(rootPath: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd: rootPath,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" }
  });
}

function commitAll(rootPath: string, message = "initial"): string {
  git(rootPath, ["add", "."]);
  git(rootPath, [
    "-c",
    "user.name=Workspace Test",
    "-c",
    "user.email=workspace@example.invalid",
    "commit",
    "-q",
    "-m",
    message
  ]);
  return git(rootPath, ["rev-parse", "HEAD"]).trim();
}

function serviceAt(
  workspaceRoot: string,
  sourceRoot: string | null = null,
  options: Partial<Omit<WorkspaceServiceOptions, "root">> = {}
): { service: WorkspaceService; advance: (ms: number) => void } {
  let now = 1_000_000;
  const service = new WorkspaceService({
    root: workspaceRoot,
    now: () => now,
    selectDirectory: async () => sourceRoot,
    ...options
  });
  services.push(service);
  return {
    service,
    advance(ms: number) {
      now += ms;
    }
  };
}

function confirmation(receipt: WorkspaceOperationReceipt): WorkspaceConfirmation {
  assert.ok(receipt.confirmation, `预期确认项，实际 ${receipt.code}: ${receipt.message}`);
  return receipt.confirmation;
}

function sourceSnapshot(rootPath: string, prefix = ""): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const entry of readdirSync(rootPath, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (relative === ".git") continue;
    const absolute = join(rootPath, entry.name);
    if (entry.isSymbolicLink()) {
      snapshot[relative] = `link:${readFileSync(absolute, "utf8")}`;
    } else if (entry.isDirectory()) {
      Object.assign(snapshot, sourceSnapshot(absolute, relative));
    } else {
      snapshot[relative] = readFileSync(absolute, "utf8");
    }
  }
  return snapshot;
}

afterEach(() => {
  for (const service of services.splice(0)) service.close();
  for (const directory of temporaryRoots.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("空根可启动；登记库遗失与未登记项目均保留且明确报错", async () => {
  const emptyRoot = root();
  const emptyService = new WorkspaceService({ root: emptyRoot });
  const empty = await emptyService.restoreWorkspaces();
  assert.equal(empty.error, null);
  assert.equal(empty.workspaces.length, 0);
  emptyService.close();

  const workspaceRoot = root();
  const { service } = serviceAt(workspaceRoot);
  const pending = confirmation(service.prepareCreate("不可删除实验室"));
  const created = await service.confirmOperation(pending.confirmationId);
  const note = join(workspaceRoot, created.workspace!.workspaceId, "project", "only-copy.txt");
  writeFileSync(note, "keep");
  service.close();
  const registry = join(workspaceRoot, "registry.sqlite");
  const savedRegistry = join(workspaceRoot, "registry.sqlite.saved");
  const { renameSync } = await import("node:fs");
  renameSync(registry, savedRegistry);
  const missing = new WorkspaceService({ root: workspaceRoot });
  const restored = await missing.restoreWorkspaces();
  assert.ok(restored.error);
  assert.equal(restored.activeWorkspace, null);
  assert.equal(readFileSync(note, "utf8"), "keep");
  const again = await missing.restoreWorkspaces();
  assert.ok(again.error);
  assert.equal(readFileSync(note, "utf8"), "keep");
  missing.close();

  renameSync(savedRegistry, registry);
  const orphanId = "ws-00000000-0000-0000-0000-000000000000";
  mkdirSync(join(workspaceRoot, orphanId, "project"), { recursive: true });
  const residual = new WorkspaceService({ root: workspaceRoot });
  const residualResult = await residual.restoreWorkspaces();
  assert.equal(residualResult.error?.code, "workspace-unavailable");
  assert.equal(existsSync(join(workspaceRoot, orphanId)), true);
  residual.close();
});

test("创建前不落项目，确认后生成真实记录，重复确认与重启恢复幂等", async () => {
  const workspaceRoot = root();
  const first = serviceAt(workspaceRoot);
  const prepared = first.service.prepareCreate("K 线大模型实验室");
  assert.ok(prepared.confirmation);
  assert.equal(first.service.listWorkspaces().length, 0);
  const pending = confirmation(prepared);
  const created = await first.service.confirmOperation(pending.confirmationId);
  assert.equal(created.ok, true);
  assert.equal(created.workspace?.displayName, "K 线大模型实验室");
  assert.ok(created.workspace?.workspaceId.startsWith("ws-"));
  assert.ok(existsSync(join(workspaceRoot, created.workspace!.workspaceId, "project")));
  assert.equal(existsSync(join(workspaceRoot, created.workspace!.workspaceId, "project", ".git")), false);

  const repeated = await first.service.confirmOperation(pending.confirmationId);
  assert.equal(repeated.workspace?.workspaceId, created.workspace?.workspaceId);
  assert.equal(first.service.listWorkspaces().length, 1);
  first.service.close();

  const reopened = new WorkspaceService({ root: workspaceRoot });
  const restored = await reopened.restoreWorkspaces();
  assert.equal(restored.activeWorkspace?.workspaceId, created.workspace?.workspaceId);
  assert.equal(restored.activeWorkspace?.isOpen, true);
  const duplicateAfterRestart = await reopened.confirmOperation(pending.confirmationId);
  assert.equal(duplicateAfterRestart.workspace?.workspaceId, created.workspace?.workspaceId);
  assert.equal(reopened.listWorkspaces().length, 1);
  reopened.close();
});

test("取消、改名、过期和非法名称都不会创建工作区", async () => {
  const workspaceRoot = root();
  const { service, advance } = serviceAt(workspaceRoot);
  const cancelled = confirmation(service.prepareCreate("取消实验室"));
  service.cancelOperation(cancelled.confirmationId);
  assert.equal((await service.confirmOperation(cancelled.confirmationId)).code, "confirmation-not-found");

  const original = confirmation(service.prepareCreate("旧名称实验室"));
  const renamed = confirmation(service.updateCreateName(original.confirmationId, "新名称实验室"));
  assert.notEqual(renamed.confirmationId, original.confirmationId);
  assert.equal((await service.confirmOperation(original.confirmationId)).code, "confirmation-not-found");
  const created = await service.confirmOperation(renamed.confirmationId);
  assert.equal(created.workspace?.displayName, "新名称实验室");

  const expiring = confirmation(service.prepareCreate("过期实验室"));
  advance(WORKSPACE_CONFIRMATION_TTL_MS);
  assert.equal((await service.confirmOperation(expiring.confirmationId)).code, "confirmation-expired");
  for (const name of ["", "../escape", "a/b", "a\\b", ".", "..", "a\u0000b"]) {
    assert.equal(service.prepareCreate(name).code, "invalid-input", name);
  }
  assert.equal(service.listWorkspaces().length, 1);
});

test("同名工作区身份隔离，并发确认只创建一个项目", async () => {
  const workspaceRoot = root();
  const { service } = serviceAt(workspaceRoot);
  const first = confirmation(service.prepareCreate("同名实验室"));
  const second = confirmation(service.prepareCreate("同名实验室"));
  assert.notEqual(first.workspaceId, second.workspaceId);
  const [a, b] = await Promise.all([
    service.confirmOperation(first.confirmationId),
    service.confirmOperation(first.confirmationId)
  ]);
  assert.equal(a.workspace?.workspaceId, first.workspaceId);
  assert.equal(b.workspace?.workspaceId, first.workspaceId);
  await service.confirmOperation(second.confirmationId);
  const workspaces = service.listWorkspaces();
  assert.equal(workspaces.length, 2);
  assert.equal(new Set(workspaces.map((workspace) => workspace.workspaceId)).size, 2);
  assert.equal(workspaces.filter((workspace) => workspace.isOpen).length, 1);
});

test("多工作区打开与恢复使用 workspaceId，不错误复用名称", async () => {
  const workspaceRoot = root();
  const { service } = serviceAt(workspaceRoot);
  const a = confirmation(service.prepareCreate("实验室 A"));
  const b = confirmation(service.prepareCreate("实验室 B"));
  await service.confirmOperation(a.confirmationId);
  await service.confirmOperation(b.confirmationId);
  assert.equal((await service.openWorkspace(a.workspaceId)).workspace?.workspaceId, a.workspaceId);
  assert.equal((await service.openWorkspace("ws-00000000-0000-0000-0000-000000000000")).code, "workspace-not-found");
  assert.equal((await service.openWorkspace("invalid")).code, "invalid-input");
  const active = service.listWorkspaces().filter((workspace) => workspace.isOpen);
  assert.deepEqual(active.map((workspace) => workspace.workspaceId), [a.workspaceId]);
});

test("只读盘点覆盖暂存、未暂存、未跟踪和敏感排除；已提交导入不含本地改动", async () => {
  const source = root();
  const workspaceRoot = root();
  git(source, ["init", "-q"]);
  write(source, "base.txt", "base");
  commitAll(source);
  write(source, "base.txt", "unstaged");
  write(source, "staged.txt", "staged");
  git(source, ["add", "staged.txt"]);
  write(source, "staged.txt", "staged + unstaged");
  write(source, "untracked.txt", "untracked");
  write(source, ".env", "DO_NOT_READ");
  write(source, "id_rsa", "DO_NOT_READ");
  write(source, "node_modules/pkg/index.js", "dependency");
  write(source, "dist/app.js", "cache");
  const outside = root();
  write(outside, "outside.txt", "outside");
  symlinkSync(join(outside, "outside.txt"), join(source, "linked.txt"));

  const { service } = serviceAt(workspaceRoot, source);
  const inspected = confirmation(await service.prepareImport("working-tree"));
  const base = inspected.inventory?.files.find((file) => file.path === "base.txt");
  const staged = inspected.inventory?.files.find((file) => file.path === "staged.txt");
  assert.deepEqual(base?.changes, ["unstaged"]);
  assert.deepEqual(staged?.changes, ["staged", "unstaged"]);
  assert.ok(inspected.inventory?.files.some((file) => file.path === "untracked.txt"));
  assert.ok(inspected.inventory?.skipped.some((file) => file.reason === "symlink"));
  assert.ok(inspected.inventory?.skipped.some((file) => file.reason === "sensitive"));
  assert.ok(inspected.inventory?.skipped.some((file) => file.reason === "dependency"));
  assert.ok(inspected.inventory?.skipped.some((file) => file.reason === "cache"));
  const sourceBefore = sourceSnapshot(source);
  const imported = await service.confirmOperation(inspected.confirmationId);
  assert.equal(imported.ok, true);
  const project = join(workspaceRoot, imported.workspace!.workspaceId, "project");
  assert.equal(readFileSync(join(project, "base.txt"), "utf8"), "unstaged");
  assert.equal(readFileSync(join(project, "staged.txt"), "utf8"), "staged + unstaged");
  assert.equal(readFileSync(join(project, "untracked.txt"), "utf8"), "untracked");
  assert.equal(existsSync(join(project, ".env")), false);
  assert.equal(existsSync(join(project, "id_rsa")), false);
  assert.equal(existsSync(join(project, "linked.txt")), false);
  assert.equal(existsSync(join(project, ".git")), false);
  assert.deepEqual(sourceSnapshot(source), sourceBefore);

  const committed = confirmation(await service.prepareImport("committed"));
  const committedImport = await service.confirmOperation(committed.confirmationId);
  const committedProject = join(workspaceRoot, committedImport.workspace!.workspaceId, "project");
  assert.equal(readFileSync(join(committedProject, "base.txt"), "utf8"), "base");
  assert.equal(existsSync(join(committedProject, "staged.txt")), false);
  assert.equal(existsSync(join(committedProject, "untracked.txt")), false);
  assert.deepEqual(sourceSnapshot(source), sourceBefore);
});

test("Git 子目录按所选前缀读取提交对象，不混入父目录内容", async () => {
  const parent = root();
  const source = join(parent, "sample-repo");
  mkdirSync(source, { recursive: true });
  write(parent, "note.txt", "parent");
  write(source, "note.txt", "saved");
  write(source, "inside.txt", "inside");
  write(parent, "outside.txt", "outside");
  git(parent, ["init", "-q"]);
  commitAll(parent);
  const workspaceRoot = root();
  const { service } = serviceAt(workspaceRoot, source);
  const pending = confirmation(await service.prepareImport("committed"));
  assert.equal(pending.inventory?.repositoryPrefix, "sample-repo/");
  assert.ok(pending.inventory?.files.some((file) => file.path === "note.txt"));
  const imported = await service.confirmOperation(pending.confirmationId);
  assert.equal(imported.ok, true);
  const project = join(workspaceRoot, imported.workspace!.workspaceId, "project");
  assert.equal(readFileSync(join(project, "note.txt"), "utf8"), "saved");
  assert.equal(readFileSync(join(project, "inside.txt"), "utf8"), "inside");
  assert.equal(existsSync(join(project, "outside.txt")), false);
});

test("工作树按文件展开未跟踪目录并统计正确路径", async () => {
  const source = root();
  git(source, ["init", "-q"]);
  write(source, "base.txt", "base");
  commitAll(source);
  mkdirSync(join(source, "drafts"));
  write(source, "drafts/local.txt", "local note");
  const workspaceRoot = root();
  const { service } = serviceAt(workspaceRoot, source);
  const pending = confirmation(await service.prepareImport("working-tree"));
  assert.equal(pending.inventory?.untrackedCount, 1);
  const local = pending.inventory?.files.find((file) => file.path === "drafts/local.txt");
  assert.deepEqual(local?.changes, ["untracked"]);
});

test("数据库写入失败会清理新目录，不产生可用工作区", async () => {
  const workspaceRoot = root();
  const store = new WorkspaceStore(workspaceRoot);
  store.createWorkspace = () => {
    throw new WorkspaceError("create-failed", "模拟数据库写入失败");
  };
  const { service } = serviceAt(workspaceRoot, null, { store });
  const pending = confirmation(service.prepareCreate("写入失败实验室"));
  const result = await service.confirmOperation(pending.confirmationId);
  assert.equal(result.code, "create-failed");
  assert.equal(service.listWorkspaces().length, 0);
  assert.equal(existsSync(join(workspaceRoot, pending.workspaceId)), false);
});

test("导入不会执行源项目 hooks 或外部过滤器", async () => {
  const source = root();
  const workspaceRoot = root();
  git(source, ["init", "-q"]);
  write(source, "base.txt", "base");
  commitAll(source);
  const marker = join(root(), "hook-ran");
  const script = join(source, "hook-tool.sh");
  writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\n`);
  chmodSync(script, 0o755);
  writeFileSync(join(source, ".git", "hooks", "pre-commit"), readFileSync(script));
  chmodSync(join(source, ".git", "hooks", "pre-commit"), 0o755);
  write(source, ".gitattributes", "*.txt filter=evil\n");
  git(source, ["config", "filter.evil.clean", script]);
  git(source, ["config", "filter.evil.smudge", script]);

  const { service } = serviceAt(workspaceRoot, source);
  const working = confirmation(await service.prepareImport("working-tree"));
  await service.confirmOperation(working.confirmationId);
  const committed = confirmation(await service.prepareImport("committed"));
  await service.confirmOperation(committed.confirmationId);
  assert.equal(existsSync(marker), false);
  assert.equal(service.listWorkspaces().length, 2);
});

test("空目录与无提交仓库可建立初始快照，明确没有基准提交", async () => {
  const empty = root();
  const workspaceRoot = root();
  const emptyService = serviceAt(workspaceRoot, empty);
  const emptyPending = confirmation(await emptyService.service.prepareImport("initial-snapshot"));
  assert.equal(emptyPending.inventory?.fileCount, 0);
  const emptyResult = await emptyService.service.confirmOperation(emptyPending.confirmationId);
  assert.equal(emptyResult.workspace?.baseline.kind, "snapshot");
  assert.equal(emptyResult.workspace?.baseline.reference, null);

  const noCommit = root();
  git(noCommit, ["init", "-q"]);
  write(noCommit, "note.txt", "untracked");
  const noCommitService = serviceAt(workspaceRoot, noCommit);
  const pending = confirmation(await noCommitService.service.prepareImport("committed"));
  assert.equal(pending.inventory?.scope, "initial-snapshot");
  assert.equal(pending.inventory?.hasGitRepository, true);
  assert.equal(pending.inventory?.hasCommits, false);
  const imported = await noCommitService.service.confirmOperation(pending.confirmationId);
  assert.equal(readFileSync(join(workspaceRoot, imported.workspace!.workspaceId, "project", "note.txt"), "utf8"), "untracked");
});

test("检查后源变化、取消和复制失败均无可用品", async () => {
  const source = root();
  const workspaceRoot = root();
  write(source, "note.txt", "before");
  const changedService = serviceAt(workspaceRoot, source);
  const changed = confirmation(await changedService.service.prepareImport("initial-snapshot"));
  write(source, "note.txt", "after");
  assert.equal((await changedService.service.confirmOperation(changed.confirmationId)).code, "source-changed");
  assert.equal(changedService.service.listWorkspaces().length, 0);

  const cancelledService = serviceAt(workspaceRoot, null);
  assert.equal((await cancelledService.service.prepareImport("committed")).code, "cancelled");
  assert.equal(cancelledService.service.listWorkspaces().length, 0);

  write(source, "note.txt", "before");
  const failingService = serviceAt(workspaceRoot, source, {
    copier: async (sourceRoot, destinationRoot, file) => {
      if (file.path === "note.txt") {
        throw new WorkspaceError("import-failed", "模拟复制失败");
      }
      return defaultWorkspaceFileCopier(sourceRoot, destinationRoot, file);
    }
  });
  const failing = confirmation(await failingService.service.prepareImport("initial-snapshot"));
  assert.equal((await failingService.service.confirmOperation(failing.confirmationId)).code, "import-failed");
  assert.equal(failingService.service.listWorkspaces().length, 0);
  assert.deepEqual(readdirSync(workspaceRoot).filter((name) => name.startsWith(".staging-")), []);
});

test("执行中取消返回忙碌，真实导入完成后不能改写为已取消", async () => {
  const source = root();
  const workspaceRoot = root();
  write(source, "note.txt", "before");
  let releaseGate!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  let signalEntered!: () => void;
  const entered = new Promise<void>((resolve) => {
    signalEntered = resolve;
  });
  const { service } = serviceAt(workspaceRoot, source, {
    copier: async (...args) => {
      signalEntered();
      await gate;
      return defaultWorkspaceFileCopier(...args);
    }
  });
  const pending = confirmation(await service.prepareImport("working-tree"));
  const importing = service.confirmOperation(pending.confirmationId);
  await entered;
  const during = service.cancelOperation(pending.confirmationId);
  assert.equal(during.code, "operation-busy");
  releaseGate();
  const result = await importing;
  assert.equal(result.ok, true);
  const completed = service.cancelOperation(pending.confirmationId);
  assert.equal(completed.code, "operation-busy");
  assert.equal(service.listWorkspaces().length, 1);
});

test("恢复在途导入不会删除有效租约，缺项副本不能提交", async () => {
  for (const kind of ["same-instance", "second-instance", "incomplete"]) {
    const source = root();
    const workspaceRoot = root();
    write(source, "a.txt", "one");
    write(source, "note.txt", "saved");
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let signalEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      signalEntered = resolve;
    });
    const { service } = serviceAt(workspaceRoot, source, {
      copier: async (...args) => {
        await defaultWorkspaceFileCopier(...args);
        if (args[2].path === "a.txt") {
          signalEntered();
          await gate;
        }
      }
    });
    const pending = confirmation(await service.prepareImport("working-tree"));
    const importing = service.confirmOperation(pending.confirmationId);
    await entered;
    try {
      if (kind === "same-instance") {
        await service.restoreWorkspaces();
      } else if (kind === "second-instance") {
        const other = new WorkspaceService({ root: workspaceRoot, now: () => 1_000_000 });
        services.push(other);
        await other.restoreWorkspaces();
      } else {
        rmSync(join(workspaceRoot, `.staging-${pending.workspaceId}`), {
          recursive: true,
          force: true
        });
      }
    } finally {
      releaseGate();
    }
    const result = await importing;
    const project = join(workspaceRoot, pending.workspaceId, "project");
    if (kind === "incomplete") {
      assert.equal(result.ok, false);
      assert.equal(service.listWorkspaces().length, 0);
    } else {
      assert.equal(result.ok, true);
      assert.deepEqual(readdirSync(project).sort(), ["a.txt", "note.txt"]);
    }
  }
});

test("恢复会报告缺失目录、损坏数据库并清理中断暂存", async () => {
  const workspaceRoot = root();
  const { service } = serviceAt(workspaceRoot);
  const pending = confirmation(service.prepareCreate("恢复实验室"));
  const created = await service.confirmOperation(pending.confirmationId);
  rmSync(join(workspaceRoot, created.workspace!.workspaceId, "project"), { recursive: true });
  const missing = await service.restoreWorkspaces();
  assert.equal(missing.activeWorkspace, null);
  assert.equal(missing.error?.code, "workspace-unavailable");
  assert.ok(missing.workspaces.every((workspace) => workspace.status === "unavailable" && !workspace.isOpen));
  assert.ok(service.listWorkspaces().every((workspace) => !workspace.isOpen));

  mkdirSync(join(workspaceRoot, `.staging-${created.workspace!.workspaceId}`, "project"), { recursive: true });
  writeFileSync(
    join(workspaceRoot, `.staging-${created.workspace!.workspaceId}`, "operation.json"),
    JSON.stringify({
      confirmationId: pending.confirmationId,
      workspaceId: created.workspace!.workspaceId,
      ownerRunId: "interrupted-run",
      updatedAt: 0
    })
  );
  await service.restoreWorkspaces();
  assert.equal(existsSync(join(workspaceRoot, `.staging-${created.workspace!.workspaceId}`)), false);

  const corruptRoot = root();
  writeFileSync(join(corruptRoot, "registry.sqlite"), "not a sqlite database");
  const corrupt = new WorkspaceService({ root: corruptRoot });
  const restored = await corrupt.restoreWorkspaces();
  assert.ok(restored.error);
  assert.equal(readFileSync(join(corruptRoot, "registry.sqlite"), "utf8"), "not a sqlite database");
  corrupt.close();
});

test("未知存储版本拒绝恢复并保留数据", async () => {
  const workspaceRoot = root();
  const store = new WorkspaceStore(workspaceRoot);
  store.close();
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(workspaceRoot, "registry.sqlite"));
  db.exec("PRAGMA user_version = 99");
  db.close();
  const service = new WorkspaceService({ root: workspaceRoot });
  const restored = await service.restoreWorkspaces();
  assert.equal(restored.error?.code, "storage-version-unsupported");
  assert.equal(existsSync(join(workspaceRoot, "registry.sqlite")), true);
  service.close();
});

test("IPC 校验非法参数、未授权来源与不存在操作", async () => {
  const workspaceRoot = root();
  const { service } = serviceAt(workspaceRoot);
  const handlers = new Map<string, (event: IpcMainInvokeEvent, payload: unknown) => unknown>();
  const ipc = {
    handle(channel: string, handler: (event: IpcMainInvokeEvent, payload: unknown) => unknown) {
      handlers.set(channel, handler);
    },
    removeHandler(channel: string) {
      handlers.delete(channel);
    }
  } as IpcMain;
  const mainFrame = { url: "file:///app/out/renderer/index.html" };
  const unregister = registerWorkspaceIpc(ipc, service, {
    getWindow: () => ({ webContents: { id: 42, mainFrame } }),
    productionUrl: mainFrame.url
  });
  const event = {
    sender: { id: 42 },
    senderFrame: mainFrame
  } as IpcMainInvokeEvent;
  const call = async (channel: string, payload: unknown): Promise<WorkspaceOperationReceipt> => {
    const handler = handlers.get(channel);
    assert.ok(handler, channel);
    return (await handler(event, payload)) as WorkspaceOperationReceipt;
  };
  assert.equal((await call("workspaces:prepare-create", { displayName: 42 })).code, "invalid-input");
  assert.equal((await call("workspaces:prepare-import", { scope: "everything" })).code, "invalid-input");
  assert.equal((await call("workspaces:confirm-operation", { confirmationId: 1 })).code, "invalid-input");
  assert.equal((await call("workspaces:confirm-operation", { confirmationId: "confirm-00000000-0000-0000-0000-000000000000" })).code, "confirmation-not-found");
  const untrusted = handlers.get("workspaces:prepare-create");
  assert.ok(untrusted);
  const rejected = (await untrusted(
    { senderFrame: { url: "https://example.invalid" } } as IpcMainInvokeEvent,
    { displayName: "越权实验室" }
  )) as WorkspaceOperationReceipt;
  assert.equal(rejected.code, "invalid-input");
  assert.equal(isTrustedWorkspaceSender("http://localhost:5173", { development: false }), false);
  assert.equal(
    isTrustedWorkspaceSender("http://localhost:5173/", {
      development: true,
      developmentOrigin: "http://localhost:5173/"
    }),
    true
  );
  assert.equal(
    isTrustedWorkspaceSender("http://localhost:9999/", {
      development: true,
      developmentOrigin: "http://localhost:5173/"
    }),
    false
  );
  assert.equal(
    isTrustedWorkspaceSender("file:///tmp/out/renderer/index.html", {
      productionUrl: "file:///tmp/out/renderer/index.html"
    }),
    true
  );
  assert.ok(untrusted);
  const nonWindow = (await untrusted(
    { sender: {}, senderFrame: { url: "file:///tmp/out/renderer/index.html" } } as IpcMainInvokeEvent,
    { displayName: "非主窗口实验室" }
  )) as WorkspaceOperationReceipt;
  assert.equal(nonWindow.code, "invalid-input");
  const missingSender = (await untrusted(
    { senderFrame: { url: "file:///tmp/out/renderer/index.html" } } as IpcMainInvokeEvent,
    { displayName: "缺少发送者实验室" }
  )) as WorkspaceOperationReceipt;
  assert.equal(missingSender.code, "invalid-input");
  const valid = await call("workspaces:prepare-create", { displayName: "IPC 实验室" });
  assert.ok(valid.confirmation);
  const created = await call("workspaces:confirm-operation", {
    confirmationId: valid.confirmation!.confirmationId
  });
  assert.equal(created.ok, true);
  unregister();
  assert.equal(handlers.size, 0);
});
