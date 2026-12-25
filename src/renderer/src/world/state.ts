import type { SessionSource } from "../../../shared/events";
import type {
  CatSnapshot,
  EmployeeId,
  EmployeeSnapshot,
  GridPoint,
  IsoPoint,
  WorldSnapshot
} from "../../../shared/world";
import { EMPLOYEE_IDS } from "../../../shared/world";
import { createInitialCatState, type CatRuntime } from "./cat";
import {
  EMPLOYEE_INITIAL_TILES,
  EMPLOYEE_PROFILES,
  INITIAL_FACING,
  OFFICE_MAP
} from "./layout";
import type { EmployeeMotion } from "./motion";
import { normalizeSeed } from "./random";

/**
 * Internal world state.
 *
 * `snapshot` is the only object React and the scene observe. Everything else
 * (session cursors, identity ownership, turn lifecycle/history, leftover
 * movement, cat timers, RNG cursors) lives alongside it so the published
 * snapshot stays small and immutable. The internal state is also treated as
 * immutable: reducers return a new WorldState instead of moving fields.
 */

export interface SessionOwner {
  readonly source: SessionSource;
  readonly agentId: string;
  readonly sessionId: string;
}

/**
 * Task lifecycle of the employee's current (or last known) turn.
 *
 * This is deliberately separate from `EmployeeSnapshot.sessionState`:
 * `signal.lost` changes the public connection display to "unknown" while the
 * task may already be terminally finished. Public snapshot types stay
 * unchanged; only internal reducers can see this lifecycle.
 *
 * - "none":   no turn has started for this employee yet.
 * - "active": the current turn is running or waiting for confirmation and
 *             may be resumed after a lost signal.
 * - "ended":  the current turn finished; it can never be resumed or
 *             re-activated by a started event for the same turn.
 */
export type TurnPhase = "none" | "active" | "ended";

/**
 * Bounded per-employee turn history. Most recent turn keys are kept; when the
 * limit is reached the oldest key is evicted. Keys cover the full identity
 * (source, agent, session, turn) so different sessions using the same turnId
 * do not collide.
 */
export const MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE = 64;

export interface TurnLifecycle {
  readonly phase: TurnPhase;
  /** Ended or superseded turn keys, oldest first, capped at the limit above. */
  readonly retiredTurnKeys: readonly string[];
}

export interface WorldState {
  /** Last simulated time this state was advanced to (Unix ms). */
  readonly now: number;
  readonly snapshot: WorldSnapshot;
  /** Highest sequence seen per (source, agentId, sessionId). */
  readonly cursors: Readonly<Record<string, number>>;
  /** Which session currently owns each fixed employee. */
  readonly owners: Readonly<Record<EmployeeId, SessionOwner | null>>;
  /** Employee-internal walk data. A null value means no movement target. */
  readonly motions: Readonly<Record<EmployeeId, EmployeeMotion | null>>;
  /**
   * Internal task lifecycle (terminal state survives signal.lost) and bounded
   * turn history used to reject resurrected old turns.
   */
  readonly turnLifecycles: Readonly<Record<EmployeeId, TurnLifecycle>>;
  readonly catRuntime: CatRuntime;
  /** Test/replay switch; the public demo world always has the cat enabled. */
  readonly catEnabled: boolean;
}

export interface CreateWorldStateOptions {
  readonly now?: number;
  readonly seed?: number;
  readonly catEnabled?: boolean;
}

function initialOwners(): Record<EmployeeId, SessionOwner | null> {
  return { assistant: null, researcher: null, reviewer: null };
}

function initialMotions(): Record<EmployeeId, EmployeeMotion | null> {
  return { assistant: null, researcher: null, reviewer: null };
}

function initialTurnLifecycles(): Record<EmployeeId, TurnLifecycle> {
  return {
    assistant: { phase: "none", retiredTurnKeys: [] },
    researcher: { phase: "none", retiredTurnKeys: [] },
    reviewer: { phase: "none", retiredTurnKeys: [] }
  };
}

function initialEmployees(): Record<EmployeeId, EmployeeSnapshot> {
  const employees = {} as Record<EmployeeId, EmployeeSnapshot>;
  for (const id of EMPLOYEE_IDS) {
    const profile = EMPLOYEE_PROFILES[id];
    const tile = EMPLOYEE_INITIAL_TILES[id];
    employees[id] = {
      id,
      displayName: profile.displayName,
      title: profile.title,
      sessionId: null,
      turnId: null,
      sessionState: "idle",
      activity: "idle",
      position: { x: tile.x, y: tile.y, z: 0 },
      tile: { x: tile.x, y: tile.y },
      target: null,
      facing: INITIAL_FACING,
      lastActivityAt: null
    };
  }
  return employees;
}

export function createInitialWorldState(
  options: CreateWorldStateOptions = {}
): WorldState {
  const now = options.now ?? 0;
  const seed = normalizeSeed(options.seed);
  const cat = createInitialCatState(now, seed);
  const snapshot: WorldSnapshot = {
    revision: 0,
    updatedAt: now,
    map: OFFICE_MAP,
    employees: initialEmployees(),
    cat: cat.snapshot
  };
  return {
    now,
    snapshot,
    cursors: {},
    owners: initialOwners(),
    motions: initialMotions(),
    turnLifecycles: initialTurnLifecycles(),
    catRuntime: cat.runtime,
    catEnabled: options.catEnabled ?? true
  };
}

/** Produce the next immutable snapshot, bumping revision exactly once. */
export function nextWorldSnapshot(
  snapshot: WorldSnapshot,
  at: number,
  changes: {
    readonly employees?: Readonly<Record<EmployeeId, EmployeeSnapshot>>;
    readonly cat?: CatSnapshot;
  }
): WorldSnapshot {
  return {
    ...snapshot,
    revision: snapshot.revision + 1,
    updatedAt: at,
    employees: changes.employees ?? snapshot.employees,
    cat: changes.cat ?? snapshot.cat
  };
}

function samePoint(a: IsoPoint, b: IsoPoint): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function sameOptionalTile(a: GridPoint | null, b: GridPoint | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y;
}

/** Field-by-field comparison; object identity is intentionally not required. */
export function employeeSnapshotsEqual(a: EmployeeSnapshot, b: EmployeeSnapshot): boolean {
  return (
    a.id === b.id &&
    a.displayName === b.displayName &&
    a.title === b.title &&
    a.sessionId === b.sessionId &&
    a.turnId === b.turnId &&
    a.sessionState === b.sessionState &&
    a.activity === b.activity &&
    a.facing === b.facing &&
    a.lastActivityAt === b.lastActivityAt &&
    samePoint(a.position, b.position) &&
    a.tile.x === b.tile.x &&
    a.tile.y === b.tile.y &&
    sameOptionalTile(a.target, b.target)
  );
}

export function catSnapshotsEqual(a: CatSnapshot, b: CatSnapshot): boolean {
  return (
    a.state === b.state &&
    a.facing === b.facing &&
    samePoint(a.position, b.position) &&
    a.tile.x === b.tile.x &&
    a.tile.y === b.tile.y &&
    sameOptionalTile(a.target, b.target)
  );
}
