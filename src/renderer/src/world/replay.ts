import type { SessionEvent } from "../../../shared/events";
import type { WorldSnapshot } from "../../../shared/world";
import { advanceWorldState } from "./advance";
import {
  isValidSessionEvent,
  reduceSessionEvent,
  type SessionEventReduction,
  type SessionEventRejectionReason
} from "./reducer";
import type { WorldState } from "./state";

/**
 * Event-time application and deterministic replay.
 *
 * `reduceSessionEvent` is deliberately a pure event transition: it starts any
 * new movement at the application time but does NOT first advance walking or
 * the cat clock. That is why replaying two events by calling the reducer
 * directly and advancing only once at the end loses the motion that happened
 * before a cancelling event (such as confirmation.requested).
 *
 * The helpers below make the time semantics explicit:
 *
 *   world advances from state.now to the event's application time
 *   -> then the event is reduced at that exact time.
 *
 * A timestamp older than state.now is "late": it is applied at state.now and
 * never rewinds the world clock. Equal timestamps are applied in input order.
 */

/**
 * Advance the world to `at` (never backwards), then apply one session event.
 *
 * This is the same entry the live WorldSimulation uses for every emitted
 * event, so a replay of the same events at the same times follows the same
 * time semantics as the running simulation.
 */
export function applySessionEventAt(
  state: WorldState,
  event: SessionEvent,
  at?: number
): SessionEventReduction {
  if (!isValidSessionEvent(event)) {
    // Keep malformed events inert: they must not advance the clock.
    return reduceSessionEvent(state, event, state.now);
  }

  const rawAt = at ?? event.timestamp;
  const requestedAt = Number.isFinite(rawAt) ? rawAt : state.now;
  const applicationTime = Math.max(state.now, requestedAt);
  const revisionBefore = state.snapshot.revision;
  const prepared =
    applicationTime > state.now ? advanceWorldState(state, applicationTime) : state;
  const reduction = reduceSessionEvent(prepared, event, applicationTime);

  // Advancing to the event time and applying the event is one atomic publish
  // from a subscriber's point of view. Both internal steps bump revision, so
  // collapse that pair into a single +1 for the combined event application.
  if (
    reduction.state.snapshot !== state.snapshot &&
    reduction.state.snapshot.revision !== revisionBefore + 1
  ) {
    return {
      ...reduction,
      state: {
        ...reduction.state,
        snapshot: {
          ...reduction.state.snapshot,
          revision: revisionBefore + 1
        }
      }
    };
  }
  return reduction;
}

export interface ReplayOptions {
  /**
   * Optional final time to inspect. The result is advanced to at least this
   * time (never backwards). If omitted the replay ends at the last event's
   * application time.
   */
  readonly until?: number;
  /**
   * Optional tick cadence to mirror a live WorldSimulation. Ticks happen at
   * `initialState.now + n * tickIntervalMs`, and a tick at the same timestamp
   * as an event runs first (the simulation registers its interval before
   * starting the event source). Pass WORLD_TICK_MS for exact parity with the
   * default live simulation; omit it for event-time-only replay.
   */
  readonly tickIntervalMs?: number;
}

export interface ReplayStep {
  readonly event: SessionEvent;
  readonly accepted: boolean;
  readonly reason: SessionEventRejectionReason | null;
  readonly snapshot: WorldSnapshot;
}

export interface ReplayResult {
  readonly state: WorldState;
  readonly snapshot: WorldSnapshot;
  readonly steps: readonly ReplayStep[];
}

/**
 * Replay an ordered event list from a supplied initial world state.
 *
 * - Events are applied in array order. Consequently events with the same
 *   timestamp are ordered exactly as they appear in the array.
 * - Time never goes backwards: a late event (timestamp below state.now) is
 *   applied at state.now, just like applySessionEventAt.
 * - Without `tickIntervalMs` the world is advanced only to event times and the
 *   optional `until` time. With it, interim ticks are run on the same anchor
 *   as a live simulation, giving tick/revision parity with the default
 *   WorldSimulation (assuming initialState.now was the start time).
 *
 * Pure: initialState and the event objects are never mutated.
 */
export function replaySessionEvents(
  initialState: WorldState,
  events: readonly SessionEvent[],
  options: ReplayOptions = {}
): ReplayResult {
  const tickOption = options.tickIntervalMs;
  if (
    tickOption !== undefined &&
    (typeof tickOption !== "number" || !Number.isFinite(tickOption) || tickOption <= 0)
  ) {
    throw new RangeError("tickIntervalMs must be a positive finite number");
  }
  const tickInterval = tickOption ?? null;

  if (options.until !== undefined && !Number.isFinite(options.until)) {
    throw new RangeError("until must be a finite number");
  }

  let state = initialState;
  let nextTickAt = tickInterval === null ? null : state.now + tickInterval;
  const steps: ReplayStep[] = [];

  const runTicksThrough = (target: number): void => {
    if (tickInterval === null || nextTickAt === null) return;
    while (nextTickAt <= target) {
      state = advanceWorldState(state, nextTickAt);
      nextTickAt += tickInterval;
    }
  };

  for (const event of events) {
    const rawEventTime =
      event !== null && typeof event === "object" && typeof event.timestamp === "number"
        ? event.timestamp
        : state.now;
    const target = Math.max(
      state.now,
      Number.isFinite(rawEventTime) ? rawEventTime : state.now
    );

    runTicksThrough(target);

    const reduction = applySessionEventAt(state, event, target);
    state = reduction.state;
    steps.push({
      event,
      accepted: reduction.accepted,
      reason: reduction.reason,
      snapshot: state.snapshot
    });
  }

  if (options.until !== undefined) {
    const target = Math.max(state.now, options.until);
    runTicksThrough(target);
    if (state.now < target) {
      state = advanceWorldState(state, target);
    }
  }

  return { state, snapshot: state.snapshot, steps };
}
