import type {
  DemoWorldOptions,
  WorldSimulation
} from "../../../shared/simulation";
import { createWorldSimulation } from "./simulation";

/**
 * Contract entry point: a demo world with the built-in deterministic event
 * source and the seven-state cat. For deterministic tests or a replacement
 * source use createWorldSimulation from simulation.ts.
 */
export function createDemoWorld(options: DemoWorldOptions = {}): WorldSimulation {
  return createWorldSimulation({ seed: options.seed });
}
