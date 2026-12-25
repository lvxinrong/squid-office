import type { SessionEvent, SessionEventSource } from "../../../shared/events";
import type { WorldSimulation } from "../../../shared/simulation";
import { advanceWorldState } from "./advance";
import { createDemoSessionSource } from "./demoSessionSource";
import { normalizeSeed } from "./random";
import { applySessionEventAt } from "./replay";
import {
  systemScheduler,
  type CancelScheduled,
  type WorldScheduler
} from "./scheduler";
import { createInitialWorldState, type WorldState } from "./state";

/**
 * Injectable simulation options.
 *
 * The shared contract only exposes `{ seed }` through createDemoWorld. These
 * additional fields are world-internal seams for deterministic tests/replays
 * and for replacing the demo source with another SessionEventSource later.
 * They do not change the public WorldSimulation interface.
 */
export interface WorldSimulationOptions {
  readonly seed?: number;
  readonly scheduler?: WorldScheduler;
  readonly eventSource?: SessionEventSource;
  readonly catEnabled?: boolean;
  readonly tickIntervalMs?: number;
}

export const WORLD_TICK_MS = 50;

interface SimulationRun {
  readonly id: number;
  tickCancel: CancelScheduled | null;
  cleanup: (() => void) | null;
}

/**
 * Create the world simulation driving a replaceable SessionEventSource.
 *
 * - Every start() creates a new run identity. The emit callback and the tick
 *   callback handed to a run capture that identity and are permanently inert
 *   after that run is stopped or replaced — even if a custom event source
 *   keeps an old emit function around and calls it later.
 * - stop() detaches the active run before cancelling its tick and invoking
 *   its cleanup, so nested stop()/start() calls cannot steal a cleanup from
 *   the wrong run. A cleanup returned after its run was stopped is still
 *   invoked once for that stopped run.
 * - Source start failures roll back only the run that failed: its tick is
 *   cancelled, the world becomes restartable, and a newer nested run (if one
 *   was started synchronously from a callback) is left untouched.
 * - Events are applied through applySessionEventAt with the scheduler's
 *   current time: the world advances to the event's application time before
 *   reduction, so motion before a cancelling event is never lost. Ticks that
 *   change nothing do not notify and keep the same snapshot identity, which
 *   is what useSyncExternalStore requires.
 * - External subscribe() listeners are owned by their callers and stay
 *   registered across stop()/start().
 */
export function createWorldSimulation(
  options: WorldSimulationOptions = {}
): WorldSimulation {
  const scheduler = options.scheduler ?? systemScheduler;
  const seed = normalizeSeed(options.seed);
  const tickIntervalMs =
    options.tickIntervalMs !== undefined &&
    Number.isFinite(options.tickIntervalMs) &&
    options.tickIntervalMs > 0
      ? options.tickIntervalMs
      : WORLD_TICK_MS;
  const eventSource =
    options.eventSource ?? createDemoSessionSource({ seed, scheduler });

  let state: WorldState = createInitialWorldState({
    now: scheduler.now(),
    seed,
    catEnabled: options.catEnabled ?? true
  });
  let activeRun: SimulationRun | null = null;
  let runSequence = 0;
  let subscriberSequence = 0;
  const listeners = new Map<number, () => void>();

  const notify = (): void => {
    if (listeners.size === 0) return;
    const current = [...listeners.entries()];
    for (const [id, listener] of current) {
      if (!listeners.has(id)) continue;
      try {
        listener();
      } catch (error) {
        // One broken consumer must not stop the simulation clock or hide the
        // new snapshot from the remaining subscribers.
        console.error("世界状态订阅回调失败", error);
      }
    }
  };

  const commit = (next: WorldState): void => {
    if (next === state) return;
    const previousSnapshot = state.snapshot;
    state = next;
    if (next.snapshot !== previousSnapshot) notify();
  };

  const handleEvent = (run: SimulationRun, event: SessionEvent): void => {
    if (activeRun !== run) return;
    const result = applySessionEventAt(state, event, scheduler.now());
    if (result.state === state) return;
    commit(result.state);
  };

  const tick = (): void => {
    commit(advanceWorldState(state, scheduler.now()));
  };

  const start = (): void => {
    if (activeRun !== null) return;

    runSequence += 1;
    const run: SimulationRun = {
      id: runSequence,
      tickCancel: null,
      cleanup: null
    };
    activeRun = run;

    run.tickCancel = scheduler.setInterval(() => {
      // A scheduler must cancel this timer on stop, but even a misbehaving
      // one cannot make an old run's callback advance a newer run.
      if (activeRun !== run) return;
      tick();
    }, tickIntervalMs);

    let cleanup: (() => void) | null = null;
    try {
      cleanup = eventSource.start((event) => handleEvent(run, event));
    } catch (error) {
      if (activeRun === run) {
        activeRun = null;
        if (run.tickCancel !== null) {
          const cancelTick = run.tickCancel;
          run.tickCancel = null;
          cancelTick();
        }
      }
      throw error;
    }

    if (activeRun !== run) {
      // This run was stopped (possibly stopped and replaced by a nested
      // start) while eventSource.start was still on the stack. The cleanup
      // returned now still belongs to THIS run, not to the current one.
      if (typeof cleanup === "function") cleanup();
      return;
    }
    run.cleanup = typeof cleanup === "function" ? cleanup : null;
  };

  const stop = (): void => {
    const run = activeRun;
    if (run === null) return;
    // Detach first so a cleanup that calls start()/stop() starts from clean
    // state instead of touching a half-stopped run.
    activeRun = null;

    if (run.tickCancel !== null) {
      const cancelTick = run.tickCancel;
      run.tickCancel = null;
      cancelTick();
    }

    if (run.cleanup !== null) {
      const cleanup = run.cleanup;
      run.cleanup = null;
      cleanup();
    }
  };

  return {
    getSnapshot: () => state.snapshot,
    subscribe(listener) {
      subscriberSequence += 1;
      const id = subscriberSequence;
      listeners.set(id, listener);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        listeners.delete(id);
      };
    },
    start,
    stop
  };
}
