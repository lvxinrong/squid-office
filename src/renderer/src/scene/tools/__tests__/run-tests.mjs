#!/usr/bin/env node
/**
 * 场景模块测试运行器：不需要任何测试框架，也不新增依赖。
 *
 * 用仓库自带的 typescript 把 runTests.ts 及其依赖编译到
 * node_modules/.cache/squid-scene-tests，再用 node 执行。
 *
 * 用法：node src/renderer/src/scene/tools/__tests__/run-tests.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../../../../..");
const tscPath = path.join(repoRoot, "node_modules", ".bin", "tsc");

if (!existsSync(tscPath)) {
  console.error(`找不到 tsc：${tscPath}（请先安装依赖）`);
  process.exit(1);
}

const cacheRoot = path.join(repoRoot, "node_modules", ".cache", "squid-scene-tests");
rmSync(cacheRoot, { recursive: true, force: true });
mkdirSync(cacheRoot, { recursive: true });

let exitCode = 1;

try {
  const buildDir = path.join(cacheRoot, "build");
  const configPath = path.join(cacheRoot, "tsconfig.json");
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
    const entry = path.join(
      buildDir,
      "renderer",
      "src",
      "scene",
      "tools",
      "__tests__",
      "runTests.js"
    );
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
}

process.exitCode = exitCode;
