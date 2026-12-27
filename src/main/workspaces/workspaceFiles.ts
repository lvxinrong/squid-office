import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import type {
  WorkspaceChange,
  WorkspaceImportScope,
  WorkspaceInventoryFile,
  WorkspaceSkipReason,
  WorkspaceSkippedFile,
  WorkspaceSourceType
} from "../../shared/workspace";
import { WorkspaceError } from "./workspaceErrors";

export const MAX_IMPORT_FILES = 10_000;
export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_TOTAL_BYTES = 100 * 1024 * 1024;

export interface SafeFileRecord {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

export interface FileInventory {
  readonly files: readonly SafeFileRecord[];
  readonly skipped: readonly WorkspaceSkippedFile[];
  readonly totalBytes: number;
}

export type WorkspaceFileCopier = (
  sourceRoot: string,
  destinationRoot: string,
  file: SafeFileRecord
) => Promise<void>;

export function validateWorkspaceDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (name.length === 0 || name.length > 80) return null;
  if (name === "." || name === "..") return null;
  if (/[\\/\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export function isWorkspaceId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^ws-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      value
    )
  );
}

export function isConfirmationId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^confirm-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      value
    )
  );
}

export function safeRelativePath(relativePath: string): string {
  if (
    relativePath.length === 0 ||
    relativePath.includes("\u0000") ||
    relativePath.includes("\\") ||
    relativePath.startsWith("/") ||
    /^[A-Za-z]:/.test(relativePath)
  ) {
    throw new WorkspaceError("invalid-input", "发现不安全的文件路径。");
  }
  const segments = relativePath.split("/");
  if (
    segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === "." ||
        segment === ".." ||
        /[\u0000-\u001f\u007f]/.test(segment)
    )
  ) {
    throw new WorkspaceError("invalid-input", "发现越界的文件路径。");
  }
  return segments.join("/");
}

export function controlledPath(root: string, relativePath: string): string {
  const safe = safeRelativePath(relativePath);
  const rootPath = resolve(root);
  const destination = resolve(rootPath, ...safe.split("/"));
  if (destination !== rootPath && !destination.startsWith(`${rootPath}${sep}`)) {
    throw new WorkspaceError("invalid-input", "目标路径超出工作区。");
  }
  return destination;
}

const SENSITIVE_DIRECTORIES = new Set([".ssh", ".aws", ".gnupg"]);
const DEPENDENCY_DIRECTORIES = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "Pods",
  ".venv",
  "venv",
  "__pycache__"
]);
const CACHE_DIRECTORIES = new Set([
  "dist",
  "out",
  "build",
  "target",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".gradle",
  ".idea",
  ".vscode"
]);
const GIT_METADATA = new Set([".git", ".svn", ".hg"]);
const SENSITIVE_FILES = new Set([
  ".npmrc",
  ".yarnrc",
  ".netrc",
  ".pypirc",
  ".git-credentials",
  "credentials",
  "credentials.json"
]);

function skipReasonFor(
  relativePath: string,
  directory: boolean
): WorkspaceSkipReason | null {
  const segments = relativePath.split("/");
  const basename = segments[segments.length - 1] ?? "";
  if (segments.some((segment) => GIT_METADATA.has(segment))) return "git-metadata";
  if (segments.some((segment) => SENSITIVE_DIRECTORIES.has(segment))) return "sensitive";
  if (segments.some((segment) => DEPENDENCY_DIRECTORIES.has(segment))) return "dependency";
  if (segments.some((segment) => CACHE_DIRECTORIES.has(segment))) return "cache";
  if (directory) return null;
  if (basename === ".env" || basename.startsWith(".env.")) return "sensitive";
  if (SENSITIVE_FILES.has(basename)) return "sensitive";
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)/i.test(basename)) return "sensitive";
  if (/\.(?:pem|key|p12|pfx|jks|keystore|token)$/i.test(basename)) return "sensitive";
  if (/secret/i.test(basename)) return "sensitive";
  if (basename === ".DS_Store" || /\.(?:log|tmp|swp|tsbuildinfo)$/i.test(basename)) {
    return "cache";
  }
  return null;
}

async function readRegularFile(root: string, relativePath: string): Promise<{
  readonly content: Buffer;
  readonly sha256: string;
  readonly size: number;
}> {
  const safe = safeRelativePath(relativePath);
  const absolute = controlledPath(root, safe);
  const handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new WorkspaceError("source-changed", `文件类型发生变化：${safe}`);
    }
    if (stat.size > MAX_IMPORT_FILE_BYTES) {
      throw new WorkspaceError("import-failed", `文件超过大小限制：${safe}`);
    }
    const content = await handle.readFile();
    const sha256 = createHash("sha256").update(content).digest("hex");
    return { content, sha256, size: content.byteLength };
  } finally {
    await handle.close();
  }
}

export async function inspectDirectory(root: string): Promise<FileInventory> {
  const files: SafeFileRecord[] = [];
  const skipped: WorkspaceSkippedFile[] = [];
  let totalBytes = 0;

  async function visit(directory: string, prefix: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
    for (const entry of entries) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      safeRelativePath(relativePath);
      const absolute = controlledPath(root, relativePath);
      const stat = await lstat(absolute);
      if (stat.isSymbolicLink()) {
        skipped.push({ path: relativePath, reason: "symlink" });
        continue;
      }
      const skip = skipReasonFor(relativePath, stat.isDirectory());
      if (skip) {
        skipped.push({ path: relativePath, reason: skip });
        continue;
      }
      if (stat.isDirectory()) {
        await visit(absolute, relativePath);
        continue;
      }
      if (!stat.isFile()) {
        skipped.push({ path: relativePath, reason: "unsupported" });
        continue;
      }
      if (stat.size > MAX_IMPORT_FILE_BYTES) {
        skipped.push({ path: relativePath, reason: "too-large" });
        continue;
      }
      const content = await readRegularFile(root, relativePath);
      files.push({
        path: relativePath,
        size: content.size,
        sha256: content.sha256
      });
      totalBytes += content.size;
      if (files.length > MAX_IMPORT_FILES || totalBytes > MAX_IMPORT_TOTAL_BYTES) {
        throw new WorkspaceError("import-failed", "导入内容超过文件数量或总大小限制。");
      }
    }
  }

  await visit(root, "");
  return { files, skipped, totalBytes };
}

export function inventoryFingerprint(input: {
  readonly scope: WorkspaceImportScope;
  readonly sourceType: WorkspaceSourceType;
  readonly baseCommit: string | null;
  readonly repositoryPrefix?: string;
  readonly files: readonly {
    readonly path: string;
    readonly sha256: string;
    readonly changes?: readonly WorkspaceChange[];
  }[];
  readonly skipped: readonly WorkspaceSkippedFile[];
}): string {
  const normalized = {
    scope: input.scope,
    sourceType: input.sourceType,
    baseCommit: input.baseCommit,
    repositoryPrefix: input.repositoryPrefix ?? "",
    files: [...input.files]
      .map((file) => ({
        path: file.path,
        sha256: file.sha256,
        changes: [...(file.changes ?? [])].sort()
      }))
      .sort((a, b) => a.path.localeCompare(b.path, "en")),
    skipped: [...input.skipped].sort((a, b) =>
      `${a.path}:${a.reason}`.localeCompare(`${b.path}:${b.reason}`, "en")
    )
  };
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

export const defaultWorkspaceFileCopier: WorkspaceFileCopier = async (
  sourceRoot,
  destinationRoot,
  file
) => {
  const content = await readRegularFile(sourceRoot, file.path);
  if (content.sha256 !== file.sha256 || content.size !== file.size) {
    throw new WorkspaceError("source-changed", `源文件已变化，请重新盘点：${file.path}`);
  }
  const destination = controlledPath(destinationRoot, file.path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, content.content, { flag: "wx" });
};

export async function copyInventoryFiles(input: {
  readonly sourceRoot: string;
  readonly destinationRoot: string;
  readonly files: readonly WorkspaceInventoryFile[];
  readonly copier?: WorkspaceFileCopier;
  readonly onFileCopied?: () => Promise<void>;
}): Promise<void> {
  const copier = input.copier ?? defaultWorkspaceFileCopier;
  for (const file of input.files) {
    safeRelativePath(file.path);
    await copier(input.sourceRoot, input.destinationRoot, file);
    await input.onFileCopied?.();
  }
}

export async function verifySnapshotCompleteness(
  root: string,
  expectedFiles: readonly WorkspaceInventoryFile[]
): Promise<void> {
  const actual = await inspectDirectory(root);
  if (actual.skipped.length > 0) {
    throw new WorkspaceError("import-failed", "副本包含确认范围之外的文件。");
  }
  if (actual.files.length !== expectedFiles.length) {
    throw new WorkspaceError("import-failed", "副本文件数量与确认清单不一致。");
  }
  const actualByPath = new Map(actual.files.map((file) => [file.path, file]));
  for (const expected of expectedFiles) {
    const file = actualByPath.get(expected.path);
    if (!file || file.size !== expected.size || file.sha256 !== expected.sha256) {
      throw new WorkspaceError("import-failed", `副本与确认清单不一致：${expected.path}`);
    }
  }
}

export { skipReasonFor as workspaceSkipReason };
