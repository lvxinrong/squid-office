/**
 * 测试入口：run-tests.mjs 把它编译成 CommonJS 后用 node 执行。
 */

import "./raster.test";
import "./assets.test";
import "./wallLayout.test";
import { runRegisteredTests } from "./harness";

runRegisteredTests();
