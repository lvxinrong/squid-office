/**
 * Test entry. run-tests.mjs compiles this file (and only its imports) into a
 * temporary CommonJS directory and executes it with Node.
 */

import "./coordinates.test";
import "./map.test";
import "./reducer.test";
import "./cat.test";
import "./simulation.test";
import "./review.test";
import { runRegisteredTests } from "./harness";

runRegisteredTests();
