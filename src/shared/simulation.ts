import type { WorldSnapshot } from "./world";

export interface DemoWorldOptions {
  readonly seed?: number;
}

export interface WorldSimulation {
  getSnapshot(): WorldSnapshot;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
}
