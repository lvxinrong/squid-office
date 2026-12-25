/**
 * Tiny dependency-free test harness.
 *
 * The V0.0-A contract forbids adding a test framework dependency. The world
 * tests are nevertheless ordinary TypeScript modules, typed by the same
 * strict `tsconfig.web.json` as the app, and executed by `run-tests.mjs`.
 */

interface TestCase {
  readonly name: string;
  readonly run: () => void;
}

const cases: TestCase[] = [];

export function test(name: string, run: () => void): void {
  cases.push({ name, run });
}

export function assert(condition: unknown, message = "断言失败"): asserts condition {
  if (!condition) throw new Error(message);
}

function format(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return String(value);
  }
  if (value === undefined) return "undefined";
  if (typeof value === "function") return "[function]";
  try {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) return String(value);
    return encoded.length > 400 ? `${encoded.slice(0, 400)}…` : encoded;
  } catch {
    return String(value);
  }
}

export function same(actual: unknown, expected: unknown, message = "引用不相等"): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}\n  实际: ${format(actual)}\n  期望: ${format(expected)}`);
  }
}

export function equal<T>(actual: T, expected: T, message = "值不相等"): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}\n  实际: ${format(actual)}\n  期望: ${format(expected)}`);
  }
}

function findMismatch(actual: unknown, expected: unknown, path: string): string | null {
  if (Object.is(actual, expected)) return null;

  if (typeof actual !== "object" || actual === null || typeof expected !== "object" || expected === null) {
    return `${path}: 期望 ${format(expected)}，实际 ${format(actual)}`;
  }

  const actualArray = Array.isArray(actual);
  const expectedArray = Array.isArray(expected);
  if (actualArray || expectedArray) {
    if (!actualArray || !expectedArray) {
      return `${path}: 数组/对象类型不一致`;
    }
    if (actual.length !== expected.length) {
      return `${path}: 长度期望 ${expected.length}，实际 ${actual.length}`;
    }
    for (let index = 0; index < actual.length; index += 1) {
      const mismatch = findMismatch(actual[index], expected[index], `${path}[${index}]`);
      if (mismatch !== null) return mismatch;
    }
    return null;
  }

  const actualRecord = actual as Record<string, unknown>;
  const expectedRecord = expected as Record<string, unknown>;
  const actualKeys = Object.keys(actualRecord);
  const expectedKeys = Object.keys(expectedRecord);
  if (actualKeys.length !== expectedKeys.length) {
    return `${path}: 键数量期望 ${expectedKeys.length}，实际 ${actualKeys.length}（${expectedKeys.join(",")}）`;
  }
  for (const key of actualKeys) {
    if (!Object.prototype.hasOwnProperty.call(expectedRecord, key)) {
      return `${path}: 出现多余键 ${key}`;
    }
    const mismatch = findMismatch(actualRecord[key], expectedRecord[key], `${path}.${key}`);
    if (mismatch !== null) return mismatch;
  }
  return null;
}

export function deepEqual(actual: unknown, expected: unknown, message = "深比较失败"): void {
  const mismatch = findMismatch(actual, expected, "$");
  if (mismatch !== null) throw new Error(`${message}\n  ${mismatch}`);
}

export function runRegisteredTests(): void {
  let failures = 0;
  const started = Date.now();
  for (const item of cases) {
    try {
      item.run();
      console.log(`  ✓ ${item.name}`);
    } catch (error) {
      failures += 1;
      console.error(`  ✗ ${item.name}`);
      console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }
  }
  const elapsed = Date.now() - started;
  console.log(
    `\n${cases.length - failures}/${cases.length} passed in ${elapsed}ms` +
      (failures > 0 ? ` — ${failures} failed` : "")
  );
  if (failures > 0) throw new Error(`${failures} 个世界逻辑测试失败`);
}
