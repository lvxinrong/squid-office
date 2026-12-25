/**
 * Small clock abstraction used by the world simulation.
 *
 * Production uses the host timers through `systemScheduler`. Tests inject a
 * `ManualScheduler` (below) so simulated time, timer ordering and cleanup are
 * fully deterministic. No module-level mutable state is shared between worlds.
 */

export type CancelScheduled = () => void;

export interface WorldScheduler {
  /** Current simulated time in Unix milliseconds. */
  now(): number;
  setTimeout(callback: () => void, delayMs: number): CancelScheduled;
  setInterval(callback: () => void, intervalMs: number): CancelScheduled;
}

function safeDelay(delayMs: number): number {
  return Number.isFinite(delayMs) ? Math.max(0, delayMs) : 0;
}

/** Timer adapter for the browser (renderer) host. */
export const systemScheduler: WorldScheduler = {
  now: () => Date.now(),
  setTimeout(callback, delayMs) {
    const handle = globalThis.setTimeout(callback, safeDelay(delayMs));
    let cancelled = false;
    return () => {
      if (cancelled) return;
      cancelled = true;
      globalThis.clearTimeout(handle);
    };
  },
  setInterval(callback, intervalMs) {
    const handle = globalThis.setInterval(callback, Math.max(1, safeDelay(intervalMs)));
    let cancelled = false;
    return () => {
      if (cancelled) return;
      cancelled = true;
      globalThis.clearInterval(handle);
    };
  }
};

export interface ManualScheduler extends WorldScheduler {
  /** Run every timer due in the next `ms` milliseconds, in due-time order. */
  advance(ms: number): void;
  /** Number of scheduled timers that have not fired or been cancelled. */
  pendingCount(): number;
}

interface ScheduledTask {
  readonly id: number;
  due: number;
  readonly intervalMs: number | null;
  readonly callback: () => void;
  cancelled: boolean;
}

/**
 * A deterministic scheduler for tests and replays.
 *
 * Ties are resolved by registration order. Repeating timers are rescheduled
 * relative to their previous due time, so a slow callback cannot shift their
 * phase. Advancing a scheduler always runs due timers before returning.
 */
export function createManualScheduler(startNow = 0): ManualScheduler {
  if (!Number.isFinite(startNow)) {
    throw new RangeError("startNow must be a finite number");
  }

  let now = startNow;
  let nextId = 1;
  let tasks: ScheduledTask[] = [];

  const schedule = (
    callback: () => void,
    delayMs: number,
    intervalMs: number | null
  ): CancelScheduled => {
    const task: ScheduledTask = {
      id: nextId,
      due: now + safeDelay(delayMs),
      intervalMs,
      callback,
      cancelled: false
    };
    nextId += 1;
    tasks.push(task);
    return () => {
      task.cancelled = true;
    };
  };

  return {
    now: () => now,
    setTimeout: (callback, delayMs) => schedule(callback, delayMs, null),
    setInterval: (callback, intervalMs) =>
      schedule(callback, Math.max(1, safeDelay(intervalMs)), Math.max(1, safeDelay(intervalMs))),
    advance(ms) {
      if (!Number.isFinite(ms) || ms < 0) {
        throw new RangeError("advance(ms) expects a finite, non-negative duration");
      }
      const target = now + ms;

      for (;;) {
        let next: ScheduledTask | null = null;
        for (const task of tasks) {
          if (task.cancelled || task.due > target) continue;
          if (
            next === null ||
            task.due < next.due ||
            (task.due === next.due && task.id < next.id)
          ) {
            next = task;
          }
        }
        if (next === null) break;

        now = next.due;
        if (next.intervalMs === null) {
          // One-shot timers are consumed before their callback runs, so a
          // nested cancel call cannot make them fire twice.
          next.cancelled = true;
        } else {
          next.due += next.intervalMs;
        }
        next.callback();
      }

      now = target;
      tasks = tasks.filter((task) => !task.cancelled);
    },
    pendingCount: () => tasks.reduce((total, task) => total + (task.cancelled ? 0 : 1), 0)
  };
}
