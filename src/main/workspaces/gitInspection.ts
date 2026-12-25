import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lstat } from "node:fs/promises";
import { basename } from "node:path";
import type {
  WorkspaceChange,
  WorkspaceImportScope,
  WorkspaceInventory,
  WorkspaceInventoryFile,
  WorkspaceSkippedFile
} from "../../shared/workspace";
import { WorkspaceError } from "./workspaceErrors";
import {
  inspectDirectory,
  inventoryFingerprint,
  MAX_IMPORT_FILE_BYTES,
  safeRelativePath,
  workspaceSkipReason
} from "./workspaceFiles";

interface GitProjectStatus {
  readonly repository: boolean;
  readonly head: string | null;
  readonly prefix: string;
}

function runGit(root: string, args: readonly string[]): Buffer {
  const safeArgs = [
    "--no-optional-locks",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.untrackedCache=false",
    "-c",
    "core.pager=cat",
    "-c",
    "core.quotepath=false",
    ...args
  ];
  const result = spawnSync("git", safeArgs, {
    cwd: root,
    shell: false,
    windowsHide: true,
    timeout: 10_000,
    maxBuffer: 12 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_ATTR_SOURCE: "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
    }
  });
  if (result.error || result.status !== 0) {
    throw new WorkspaceError("import-failed", "无法只读检查这个 Git 项目。");
  }
  return result.stdout;
}

function tryGit(root: string, args: readonly string[]): Buffer | null {
  try {
    return runGit(root, args);
  } catch {
    return null;
  }
}

function gitStatus(root: string): GitProjectStatus {
  const repository =
    tryGit(root, ["rev-parse", "--is-inside-work-tree"])
      ?.toString("utf8")
      .trim() === "true";
  if (!repository) return { repository: false, head: null, prefix: "" };
  const head = tryGit(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const prefix = tryGit(root, ["rev-parse", "--show-prefix"]);
  return {
    repository: true,
    head: head ? head.toString("utf8").trim() : null,
    prefix: prefix ? prefix.toString("utf8").trim() : ""
  };
}

function changesByPath(root: string, prefix: string): ReadonlyMap<string, WorkspaceChange[]> {
  const output = tryGit(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const changes = new Map<string, WorkspaceChange[]>();
  if (!output) return changes;
  const entries = output.toString("utf8").split("\u0000");
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry || entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const rawPath = entry.slice(3);
    const directoryPath = rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
    if (prefix && !directoryPath.startsWith(prefix)) continue;
    const relativePath = safeRelativePath(
      prefix ? directoryPath.slice(prefix.length) : directoryPath
    );
    if (x === "R" || x === "C") index += 1;
    const fileChanges = changes.get(relativePath) ?? [];
    if (x && x !== " " && !fileChanges.includes("staged")) {
      fileChanges.push(x === "?" ? "untracked" : "staged");
    }
    if (y === "?" && !fileChanges.includes("untracked")) {
      fileChanges.push("untracked");
    } else if (y && y !== " " && y !== "?" && !fileChanges.includes("unstaged")) {
      fileChanges.push("unstaged");
    }
    changes.set(relativePath, fileChanges);
  }
  return changes;
}

async function assertSourceRoot(root: string): Promise<void> {
  const stat = await lstat(root);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new WorkspaceError("invalid-input", "请选择实际项目目录，不支持符号链接根目录。");
  }
}

function committedFiles(root: string, head: string, prefix: string): {
  readonly files: readonly WorkspaceInventoryFile[];
  readonly skipped: readonly WorkspaceSkippedFile[];
  readonly totalBytes: number;
} {
  const output = runGit(root, ["ls-tree", "-r", "-z", head]);
  const files: WorkspaceInventoryFile[] = [];
  const skipped: WorkspaceSkippedFile[] = [];
  let totalBytes = 0;
  for (const entry of output.toString("utf8").split("\u0000")) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    const meta = entry.slice(0, tab);
    const path = entry.slice(tab + 1);
    safeRelativePath(path);
    const [mode] = meta.split(" ");
    if (mode === "120000") {
      skipped.push({ path, reason: "symlink" });
      continue;
    }
    if (mode !== "100644" && mode !== "100755") {
      skipped.push({ path, reason: "unsupported" });
      continue;
    }
    const skip = workspaceSkipReason(path, false);
    if (skip) {
      skipped.push({ path, reason: skip });
      continue;
    }
    const objectPath = `${prefix}${path}`;
    const sizeOutput = runGit(root, ["cat-file", "-s", `${head}:${objectPath}`]);
    const size = Number(sizeOutput.toString("utf8").trim());
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new WorkspaceError("import-failed", "无法确认提交文件的大小。");
    }
    if (size > MAX_IMPORT_FILE_BYTES) {
      skipped.push({ path, reason: "too-large" });
      continue;
    }
    const content = runGit(root, ["show", `${head}:${objectPath}`]);
    const sha256 = createHash("sha256").update(content).digest("hex");
    files.push({ path, size: content.byteLength, sha256, changes: [] });
    totalBytes += content.byteLength;
    if (totalBytes > 100 * 1024 * 1024 || files.length > 10_000) {
      throw new WorkspaceError("import-failed", "导入内容超过文件数量或总大小限制。");
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path, "en"));
  return { files, skipped, totalBytes };
}

function inventoryOf(input: {
  readonly scope: WorkspaceImportScope;
  readonly sourceType: "git" | "directory";
  readonly sourceName: string;
  readonly repositoryPrefix: string;
  readonly hasGitRepository: boolean;
  readonly baseCommit: string | null;
  readonly files: readonly WorkspaceInventoryFile[];
  readonly totalBytes: number;
  readonly skipped: readonly WorkspaceSkippedFile[];
}): WorkspaceInventory {
  const hasCommits = input.baseCommit !== null;
  const stagedCount = input.files.filter((file) => file.changes.includes("staged")).length;
  const unstagedCount = input.files.filter((file) => file.changes.includes("unstaged")).length;
  const untrackedCount = input.files.filter((file) => file.changes.includes("untracked")).length;
  return {
    scope: input.scope,
    sourceType: input.sourceType,
    sourceName: input.sourceName,
    repositoryPrefix: input.repositoryPrefix,
    hasGitRepository: input.hasGitRepository,
    hasCommits,
    baseCommit: input.baseCommit,
    files: input.files,
    fileCount: input.files.length,
    totalBytes: input.totalBytes,
    stagedCount,
    unstagedCount,
    untrackedCount,
    skipped: input.skipped,
    fingerprint: inventoryFingerprint({
      scope: input.scope,
      sourceType: input.sourceType,
      baseCommit: input.baseCommit,
      repositoryPrefix: input.repositoryPrefix,
      files: input.files,
      skipped: input.skipped
    })
  };
}

export async function inspectSourceProject(
  root: string,
  requestedScope: WorkspaceImportScope
): Promise<WorkspaceInventory> {
  await assertSourceRoot(root);
  const sourceName = basename(root) || "导入项目";
  const git = gitStatus(root);
  const scope =
    requestedScope === "committed" && !git.head ? "initial-snapshot" : requestedScope;
  if (scope === "committed" && git.head) {
    const committed = committedFiles(root, git.head, git.prefix);
    return inventoryOf({
      scope,
      sourceType: "git",
      sourceName,
      repositoryPrefix: git.prefix,
      hasGitRepository: true,
      baseCommit: git.head,
      ...committed
    });
  }

  const inspected = await inspectDirectory(root);
  const changes = git.repository
    ? changesByPath(root, git.prefix)
    : new Map<string, WorkspaceChange[]>();
  const files = inspected.files.map((file) => ({
    ...file,
    changes: changes.get(file.path) ?? []
  }));
  return inventoryOf({
    scope,
    sourceType: git.repository ? "git" : "directory",
    sourceName,
    repositoryPrefix: git.prefix,
    hasGitRepository: git.repository,
    baseCommit: git.head,
    files,
    totalBytes: inspected.totalBytes,
    skipped: inspected.skipped
  });
}

export function readCommittedFile(
  root: string,
  relativePath: string,
  repositoryPrefix = ""
): Buffer {
  safeRelativePath(relativePath);
  return runGit(root, ["show", `HEAD:${repositoryPrefix}${relativePath}`]);
}
