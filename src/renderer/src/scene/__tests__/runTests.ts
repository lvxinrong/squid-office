/**
 * 测试入口：run-tests.mjs 把它编译成 CommonJS 后用 node 执行。
 */

import "./camera.test";
import "./catKeyboard.test";
import { runRegisteredTests } from "../tools/__tests__/harness";

runRegisteredTests();
