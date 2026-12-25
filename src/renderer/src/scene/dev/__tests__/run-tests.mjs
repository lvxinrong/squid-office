#!/usr/bin/env node
/**
 * 截图工具纯逻辑测试的运行器：直接用 Node 自带的 node:test，不需要任何依赖。
 *
 * 用法：node src/renderer/src/scene/dev/__tests__/run-tests.mjs
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(testDir, "capture-core.test.cjs");

const run = spawnSync(process.execPath, ["--test", entry], { stdio: "inherit" });
if (run.error) {
  console.error(run.error);
  process.exitCode = 1;
} else {
  process.exitCode = run.status ?? 1;
}
