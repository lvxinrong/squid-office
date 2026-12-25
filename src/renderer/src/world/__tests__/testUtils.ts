import type {
  SessionEvent,
  SessionEventSource,
  SessionSource,
  TaskResult
} from "../../../../shared/events";
import type { EmployeeId } from "../../../../shared/world";
import type { ManualScheduler } from "../scheduler";

export const TEST_BASE_TIME = 1_000_000;
export const DEFAULT_TURN = "turn-1";

export interface EventOptions {
  readonly turnId?: string;
  readonly result?: TaskResult;
  readonly sessionId?: string;
  readonly source?: SessionSource;
  readonly agentId?: string;
  readonly timestamp?: number;
}

/**
 * Build a SessionEvent for unit tests. Default seq timestamps grow by one
 * second; default session ids are per-employee so independent sessions can
 * reuse the same seq.
 */
export function makeEvent(
  employeeId: EmployeeId,
  seq: number,
  type: SessionEvent["type"],
  options: EventOptions = {}
): SessionEvent {
  const base = {
    source: options.source ?? "demo",
    agentId: options.agentId ?? employeeId,
    sessionId: options.sessionId ?? `session-${employeeId}`,
    seq,
    timestamp: options.timestamp ?? TEST_BASE_TIME + seq * 1_000
  };

  switch (type) {
    case "agent.activity.observed":
      return { ...base, type };
    case "agent.signal.lost":
      return { ...base, type };
    case "agent.task.started":
    case "agent.confirmation.requested":
    case "agent.task.resumed":
      return { ...base, type, turnId: options.turnId ?? DEFAULT_TURN };
    case "agent.task.finished":
      return {
        ...base,
        type,
        turnId: options.turnId ?? DEFAULT_TURN,
        result: options.result ?? "passed"
      };
  }
}

export interface ControlledSourceStats {
  starts: number;
  stops: number;
}

export interface ControlledEventSource extends SessionEventSource {
  emit(event: SessionEvent): void;
  readonly stats: ControlledSourceStats;
}

/** A test-owned SessionEventSource with an emit handle and lifecycle counts. */
export function createControlledSource(): ControlledEventSource {
  let emitter: ((event: SessionEvent) => void) | null = null;
  const stats: ControlledSourceStats = { starts: 0, stops: 0 };

  return {
    source: "demo",
    stats,
    start(emit) {
      stats.starts += 1;
      emitter = emit;
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        stats.stops += 1;
        if (emitter === emit) emitter = null;
      };
    },
    emit(event) {
      if (emitter !== null) emitter(event);
    }
  };
}

/** Advance a ManualScheduler in fixed steps, optionally observing each step. */
export function advanceInSteps(
  scheduler: ManualScheduler,
  totalMs: number,
  stepMs = 50,
  onStep?: () => void
): void {
  let remaining = totalMs;
  while (remaining > 0) {
    const step = Math.min(stepMs, remaining);
    scheduler.advance(step);
    remaining -= step;
    onStep?.();
  }
}

/** Snapshot a plain JSON-like value for before/after immutability assertions. */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Recursively freeze plain objects/arrays to catch accidental mutation. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}
