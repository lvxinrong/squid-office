/**
 * 极简测试框架：不引入任何依赖，编译后用 node 直接跑。
 * 场景模块的测试都用它，保证生成器与运行时逻辑可重复验证。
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

export function equal<T>(actual: T, expected: T, message = "值不相等"): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}\n  实际: ${String(actual)}\n  期望: ${String(expected)}`);
  }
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
  if (failures > 0) {
    throw new Error(`${failures} 个场景测试失败`);
  }
}
