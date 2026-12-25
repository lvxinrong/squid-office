import type { SessionEvent, SessionSource } from "../../../shared/events";
import type {
  EmployeeActivity,
  EmployeeId,
  EmployeeSnapshot,
  GridPoint,
  IsoDirection
} from "../../../shared/world";
import { EMPLOYEE_IDS } from "../../../shared/world";
import { OFFICE_OCCUPANCY, REST_FACING, REST_TILES, WORKSTATIONS } from "./layout";
import {
  planEmployeeWalk,
  walkFacingAt,
  type EmployeeMotion,
  type EmployeeMotionPurpose
} from "./motion";
import type { SessionOwner, TurnLifecycle, WorldState } from "./state";
import {
  MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE,
  employeeSnapshotsEqual,
  nextWorldSnapshot
} from "./state";

/**
 * Pure session-event reducer.
 *
 * It only changes world state; it never touches React, Pixi, timers or an
 * event source. The simulation calls it for every emitted SessionEvent.
 *
 * Dedupe/ordering rules (per (source, agentId, sessionId)):
 *   - seq equal to the highest seen  -> ignored, "duplicate-sequence"
 *   - seq lower than the highest seen -> ignored, "stale-sequence"
 *   - higher seq is recorded even if the event is later rejected for session
 *     or turn reasons, so a re-delivery of the rejected event stays ignored
 *
 * Turn lifecycle (internal `turnLifecycles`, independent of the public
 * connection display in `sessionState`):
 *   - a finished turn is terminal; signal.lost changes sessionState to
 *     "unknown" but never erases the terminal phase, so resumed/confirmation
 *     cannot re-activate it;
 *   - a turn that ended or was superseded is remembered in a bounded history
 *     and a new `task.started` for it is rejected, even with a fresh seq;
 *   - a started event for the currently active turn is idempotent (cursor
 *     advances, snapshot and movement stay untouched);
 *   - a not-yet-seen new turn may supersede the current one; a session switch
 *     via started is allowed only while the old lifecycle is not active.
 *
 * Employee identity is the fixed EmployeeId carried in `agentId` for this
 * phase. An unknown agentId is ignored and can never add a character.
 */

export type SessionEventRejectionReason =
  | "invalid-event"
  | "duplicate-sequence"
  | "stale-sequence"
  | "unknown-employee"
  | "session-mismatch"
  | "turn-mismatch"
  | "invalid-transition";

export interface SessionEventReduction {
  readonly state: WorldState;
  /** True when the event was valid and its transition applied. */
  readonly accepted: boolean;
  readonly reason: SessionEventRejectionReason | null;
}

/** Namespaced cursor key so identities cannot collide through concatenation. */
export function sessionCursorKey(
  source: SessionSource,
  agentId: string,
  sessionId: string
): string {
  return `${source}\u0000${agentId}\u0000${sessionId}`;
}

/** Identity of one task turn, including the session that produced it. */
export function turnIdentityKey(
  source: SessionSource,
  agentId: string,
  sessionId: string,
  turnId: string
): string {
  return `${source}\u0000${agentId}\u0000${sessionId}\u0000${turnId}`;
}

export function isEmployeeId(value: string): value is EmployeeId {
  return (EMPLOYEE_IDS as readonly string[]).includes(value);
}

export function isValidSessionEvent(event: SessionEvent): boolean {
  if (event === null || typeof event !== "object") return false;
  const raw = event as unknown as Record<string, unknown>;
  if (raw.source !== "demo" && raw.source !== "codex") return false;
  if (typeof raw.agentId !== "string" || raw.agentId.length === 0) return false;
  if (typeof raw.sessionId !== "string" || raw.sessionId.length === 0) return false;
  if (typeof raw.seq !== "number" || !Number.isInteger(raw.seq) || raw.seq < 0) {
    return false;
  }
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) return false;

  switch (raw.type) {
    case "agent.task.started":
    case "agent.confirmation.requested":
    case "agent.task.resumed":
      return typeof raw.turnId === "string" && raw.turnId.length > 0;
    case "agent.task.finished":
      return (
        typeof raw.turnId === "string" &&
        raw.turnId.length > 0 &&
        (raw.result === "passed" || raw.result === "failed" || raw.result === "unknown")
      );
    case "agent.activity.observed":
    case "agent.signal.lost":
      return true;
    default:
      return false;
  }
}

function latestActivity(current: number | null, timestamp: number): number {
  return current === null ? timestamp : Math.max(current, timestamp);
}

function sameOwner(owner: SessionOwner | null, event: SessionEvent): boolean {
  return (
    owner !== null &&
    owner.source === event.source &&
    owner.agentId === event.agentId &&
    owner.sessionId === event.sessionId
  );
}

function ownerFromEvent(event: SessionEvent): SessionOwner {
  return {
    source: event.source,
    agentId: event.agentId,
    sessionId: event.sessionId
  };
}

function ownerTurnKey(owner: SessionOwner, turnId: string): string {
  return turnIdentityKey(owner.source, owner.agentId, owner.sessionId, turnId);
}

function addRetiredTurnKey(lifecycle: TurnLifecycle, key: string): TurnLifecycle {
  if (lifecycle.retiredTurnKeys.includes(key)) return lifecycle;
  const appended = [...lifecycle.retiredTurnKeys, key];
  const retiredTurnKeys =
    appended.length > MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE
      ? appended.slice(appended.length - MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE)
      : appended;
  return { ...lifecycle, retiredTurnKeys };
}

/** Move the employee's current turn into the bounded retired history. */
function retireCurrentTurn(
  lifecycle: TurnLifecycle,
  owner: SessionOwner | null,
  turnId: string | null
): TurnLifecycle {
  if (owner === null || turnId === null) return lifecycle;
  return addRetiredTurnKey(lifecycle, ownerTurnKey(owner, turnId));
}

interface PlannedMove {
  readonly activity: EmployeeActivity;
  readonly target: GridPoint | null;
  readonly facing: IsoDirection;
  readonly motion: EmployeeMotion | null;
}

function planMove(
  employee: EmployeeSnapshot,
  purpose: EmployeeMotionPurpose,
  at: number
): PlannedMove {
  const workstation = WORKSTATIONS[employee.id];
  const destination = purpose === "workstation" ? workstation.seat : REST_TILES[employee.id];
  const plan = planEmployeeWalk(
    OFFICE_OCCUPANCY,
    employee.position,
    destination,
    employee.id,
    at
  );
  const arrivedActivity: EmployeeActivity = purpose === "workstation" ? "working" : "resting";
  const arrivedFacing: IsoDirection =
    purpose === "workstation" ? workstation.facing : REST_FACING;

  if (plan.kind === "walk") {
    return {
      activity: "walking",
      target: plan.walk.destination,
      facing: walkFacingAt(plan.walk, at) ?? employee.facing,
      motion: { walk: plan.walk, purpose }
    };
  }

  // "already-there" and "unreachable" both show the factual state at once;
  // path finding can never block reporting that the employee is working or
  // resting. (The bundled map has a route to every seat and rest spot.)
  return {
    activity: arrivedActivity,
    target: null,
    facing: arrivedFacing,
    motion: null
  };
}

function rejected(
  state: WorldState,
  reason: SessionEventRejectionReason
): SessionEventReduction {
  return { state, accepted: false, reason };
}

/**
 * Apply one session event at simulation time `at` (defaults to the event
 * timestamp). Pure: the input state is never mutated.
 *
 * This only applies the event. It intentionally does not advance walking or
 * the cat clock first; callers that replay or receive events later should use
 * `applySessionEventAt` / `replaySessionEvents` from replay.ts so motion
 * between two events is not lost.
 */
export function reduceSessionEvent(
  state: WorldState,
  event: SessionEvent,
  at?: number
): SessionEventReduction {
  if (!isValidSessionEvent(event)) return rejected(state, "invalid-event");

  const cursorKey = sessionCursorKey(event.source, event.agentId, event.sessionId);
  const previousSeq = state.cursors[cursorKey];
  if (previousSeq !== undefined) {
    if (event.seq === previousSeq) return rejected(state, "duplicate-sequence");
    if (event.seq < previousSeq) return rejected(state, "stale-sequence");
  }

  if (!isEmployeeId(event.agentId)) return rejected(state, "unknown-employee");
  const employeeId = event.agentId;

  const cursors = { ...state.cursors, [cursorKey]: event.seq };
  const withCursor: WorldState = { ...state, cursors };
  const employee = state.snapshot.employees[employeeId];
  const owner = state.owners[employeeId];
  const lifecycle = state.turnLifecycles[employeeId];
  const appliedAt = Math.max(state.now, at ?? event.timestamp);

  let ownerClaim: SessionOwner | null = null;
  let nextLifecycle: TurnLifecycle = lifecycle;
  let nextEmployee: EmployeeSnapshot | null = null;
  let nextMotion: EmployeeMotion | null | undefined;
  let accepted = false;
  let reason: SessionEventRejectionReason | null = null;

  if (event.type === "agent.task.started") {
    const eventKey = turnIdentityKey(
      event.source,
      event.agentId,
      event.sessionId,
      event.turnId
    );
    const owned = sameOwner(owner, event);
    const sameCurrentTurn = owned && employee.turnId === event.turnId;

    if (sameCurrentTurn) {
      if (lifecycle.phase === "active") {
        // Idempotent: consume the sequence cursor, but neither the snapshot
        // nor the current movement/target may be reset by a duplicate start.
        // This also keeps a lost-signal "unknown" display intact: a repeated
        // start is not evidence that the connection came back.
        return {
          state: { ...withCursor, now: appliedAt },
          accepted: true,
          reason: null
        };
      }
      return rejected(withCursor, "invalid-transition");
    }

    if (lifecycle.retiredTurnKeys.includes(eventKey)) {
      // The turn ended or was superseded. A fresh seq (or a newer timestamp)
      // does not make it a new turn.
      return rejected(withCursor, "turn-mismatch");
    }

    if (!owned) {
      if (owner === null) {
        ownerClaim = ownerFromEvent(event);
      } else if (lifecycle.phase !== "active") {
        // Ended or never-started sessions may hand the character to a new
        // session, including after signal.lost when the old turn ended.
        ownerClaim = ownerFromEvent(event);
      } else {
        // An active (possibly signal-lost) turn still owns its worker; a
        // different session must not steal it before a terminal fact arrives.
        return rejected(withCursor, "session-mismatch");
      }
    }

    // A new, unseen turn legitimately supersedes the current one. Remember
    // the previous key so it can never come back with a fresh sequence.
    nextLifecycle = {
      ...retireCurrentTurn(lifecycle, owner ?? ownerClaim, employee.turnId),
      phase: "active"
    };

    const base: EmployeeSnapshot = {
      ...employee,
      sessionId: event.sessionId,
      turnId: event.turnId,
      sessionState: "working",
      lastActivityAt: latestActivity(employee.lastActivityAt, event.timestamp)
    };
    const planned = planMove(base, "workstation", appliedAt);
    nextEmployee = {
      ...base,
      activity: planned.activity,
      target: planned.target,
      facing: planned.facing
    };
    nextMotion = planned.motion;
    accepted = true;
  } else {
    if (!sameOwner(owner, event)) {
      if (owner === null) {
        ownerClaim = ownerFromEvent(event);
      } else {
        // Late events from a previous session (or a different source) cannot
        // overwrite the current session.
        return rejected(withCursor, "session-mismatch");
      }
    }

    switch (event.type) {
      case "agent.confirmation.requested": {
        if (employee.turnId === null || employee.turnId !== event.turnId) {
          reason = "turn-mismatch";
          break;
        }
        if (
          lifecycle.phase !== "active" ||
          (employee.sessionState !== "working" &&
            employee.sessionState !== "waiting-confirmation")
        ) {
          reason = "invalid-transition";
          break;
        }
        nextEmployee = {
          ...employee,
          sessionId: event.sessionId,
          sessionState: "waiting-confirmation",
          activity: "waiting",
          target: null,
          lastActivityAt: latestActivity(employee.lastActivityAt, event.timestamp)
        };
        nextMotion = null;
        accepted = true;
        break;
      }

      case "agent.task.resumed": {
        if (employee.turnId === null || employee.turnId !== event.turnId) {
          reason = "turn-mismatch";
          break;
        }
        if (
          lifecycle.phase !== "active" ||
          (employee.sessionState !== "working" &&
            employee.sessionState !== "waiting-confirmation" &&
            employee.sessionState !== "unknown")
        ) {
          // Terminal phases never resume, even when signal.lost made the
          // public sessionState "unknown".
          reason = "invalid-transition";
          break;
        }
        const base: EmployeeSnapshot = {
          ...employee,
          sessionId: event.sessionId,
          sessionState: "working",
          lastActivityAt: latestActivity(employee.lastActivityAt, event.timestamp)
        };
        const planned = planMove(base, "workstation", appliedAt);
        nextEmployee = {
          ...base,
          activity: planned.activity,
          target: planned.target,
          facing: planned.facing
        };
        nextMotion = planned.motion;
        accepted = true;
        break;
      }

      case "agent.task.finished": {
        if (employee.turnId === null || employee.turnId !== event.turnId) {
          // A late finish for an old turn must never overwrite the current
          // turn, even when this event has a fresh sequence number.
          reason = "turn-mismatch";
          break;
        }
        if (
          lifecycle.phase !== "active" ||
          (employee.sessionState !== "working" &&
            employee.sessionState !== "waiting-confirmation" &&
            employee.sessionState !== "unknown")
        ) {
          reason = "invalid-transition";
          break;
        }
        const base: EmployeeSnapshot = {
          ...employee,
          sessionId: event.sessionId,
          sessionState: "finished",
          lastActivityAt: latestActivity(employee.lastActivityAt, event.timestamp)
        };
        const planned = planMove(base, "rest", appliedAt);
        nextEmployee = {
          ...base,
          activity: planned.activity,
          target: planned.target,
          facing: planned.facing
        };
        nextMotion = planned.motion;
        nextLifecycle = {
          ...retireCurrentTurn(lifecycle, owner ?? ownerClaim, employee.turnId),
          phase: "ended"
        };
        accepted = true;
        break;
      }

      case "agent.activity.observed": {
        nextEmployee = {
          ...employee,
          sessionId: event.sessionId,
          lastActivityAt: latestActivity(employee.lastActivityAt, event.timestamp)
        };
        accepted = true;
        break;
      }

      case "agent.signal.lost": {
        // Connection status only: the internal turn lifecycle is untouched.
        // A finished turn therefore stays terminally ended underneath the
        // public "unknown" display, and an active turn can still resume.
        nextEmployee = {
          ...employee,
          sessionId: event.sessionId,
          sessionState: "unknown",
          activity: "unknown",
          target: null
        };
        nextMotion = null;
        accepted = true;
        break;
      }
    }
  }

  if (!accepted || nextEmployee === null) {
    return rejected(withCursor, reason ?? "invalid-transition");
  }

  const currentSnapshot = state.snapshot;
  const nextSnapshot = employeeSnapshotsEqual(employee, nextEmployee)
    ? currentSnapshot
    : nextWorldSnapshot(currentSnapshot, appliedAt, {
        employees: { ...currentSnapshot.employees, [employeeId]: nextEmployee }
      });

  let nextMotions = state.motions;
  if (nextMotion !== undefined && state.motions[employeeId] !== nextMotion) {
    nextMotions = { ...state.motions, [employeeId]: nextMotion };
  }

  const nextOwners =
    ownerClaim === null ? state.owners : { ...state.owners, [employeeId]: ownerClaim };

  const nextTurnLifecycles =
    nextLifecycle === lifecycle
      ? state.turnLifecycles
      : { ...state.turnLifecycles, [employeeId]: nextLifecycle };

  return {
    state: {
      ...state,
      now: appliedAt,
      snapshot: nextSnapshot,
      cursors,
      owners: nextOwners,
      motions: nextMotions,
      turnLifecycles: nextTurnLifecycles
    },
    accepted: true,
    reason: null
  };
}
