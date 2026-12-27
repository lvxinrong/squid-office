#!/usr/bin/env node
/**
 * Dependency-free LLM layer test runner.
 *
 * Compiles all LLM node:test suites with the repository's existing TypeScript
 * compiler into an OS temp directory, runs them with Node's built-in test
 * runner, then removes the temp files.
 *
 * Usage: node src/main/llm/__tests__/run-tests.mjs
 * No real API key and no network access are required or used.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../../..");
const tscPath = path.join(repoRoot, "node_modules", ".bin", "tsc");

if (!existsSync(tscPath)) {
  console.error(`找不到 tsc：${tscPath}（请先运行 pnpm install）`);
  process.exit(1);
}

const testFiles = [
  "deepseekProvider.test.ts",
  "credentialStore.test.ts",
  "conversationService.test.ts",
  "conversationContext.test.ts",
  "conversationManager.test.ts",
  "conversationUsage.test.ts",
  "conversationLifecycle.test.ts",
  "conversationLifecycle.stress.test.ts",
  "conversationAbortReentrancy.test.ts",
  "conversationListenerRejection.test.ts"
];

const tempRoot = mkdtempSync(path.join(tmpdir(), "squid-office-llm-tests-"));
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
      noImplicitOverride: true,
      noFallthroughCasesInSwitch: true,
      forceConsistentCasingInFileNames: true,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      skipLibCheck: true,
      isolatedModules: true,
      rootDir: path.join(repoRoot, "src"),
      outDir: buildDir,
      typeRoots: [path.join(repoRoot, "node_modules", "@types")],
      types: ["node"]
    },
    files: testFiles.map((file) => path.join(testDir, file))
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
    const entries = testFiles.map((file) =>
      path.join(buildDir, "main", "llm", "__tests__", file.replace(/\.ts$/, ".js"))
    );
    const missing = entries.find((entry) => !existsSync(entry));
    if (missing !== undefined) {
      console.error(`编译成功但找不到测试入口：${missing}`);
    } else {
      const run = spawnSync(process.execPath, ["--test", ...entries], {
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
