#!/usr/bin/env node
/**
 * Dependency-free test runner for src/renderer/src/world.
 *
 * It compiles the TypeScript test entry with the repository's existing
 * typescript compiler into an OS temp directory (CommonJS, because the repo's
 * package.json is not ESM), runs it with Node, then removes the temp files.
 * No test framework or package.json change is required.
 *
 * Usage: node src/renderer/src/world/__tests__/run-tests.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../../../..");
const tscPath = path.join(repoRoot, "node_modules", ".bin", "tsc");

if (!existsSync(tscPath)) {
  console.error(`找不到 tsc：${tscPath}（请先运行 pnpm install）`);
  process.exit(1);
}

const tempRoot = mkdtempSync(path.join(tmpdir(), "squid-office-world-tests-"));
let exitCode = 1;

try {
  const buildDir = path.join(tempRoot, "build");
  const configPath = path.join(tempRoot, "tsconfig.json");
  const config = {
    compilerOptions: {
      target: "ES2022",
      module: "NodeNext",
      moduleResolution: "NodeNext",
      lib: ["ES2022", "DOM"],
      strict: true,
      noUncheckedIndexedAccess: true,
      noUnusedLocals: true,
      noUnusedParameters: true,
      noFallthroughCasesInSwitch: true,
      forceConsistentCasingInFileNames: true,
      esModuleInterop: true,
      skipLibCheck: true,
      isolatedModules: true,
      rootDir: path.join(repoRoot, "src"),
      outDir: buildDir,
      types: []
    },
    files: [path.join(testDir, "runTests.ts")]
  };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

  const compile = spawnSync(tscPath, ["-p", configPath, "--pretty", "false"], {
    cwd: repoRoot,
    stdio: "inherit"
  });
  if (compile.error) throw compile.error;
  if (compile.status !== 0) {
    exitCode = compile.status ?? 1;
  } else {
    const entry = path.join(buildDir, "renderer", "src", "world", "__tests__", "runTests.js");
    if (!existsSync(entry)) {
      console.error(`编译成功但找不到测试入口：${entry}`);
    } else {
      const run = spawnSync(process.execPath, [entry], {
        cwd: repoRoot,
        stdio: "inherit"
      });
      if (run.error) throw run.error;
      exitCode = run.status ?? 1;
    }
  }
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}

process.exitCode = exitCode;
