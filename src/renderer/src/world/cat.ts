import type {
  CatSnapshot,
  CatState,
  EmployeeId,
  EmployeeSnapshot,
  GridPoint,
  IsoDirection,
  IsoPoint
} from "../../../shared/world";
import { EMPLOYEE_IDS } from "../../../shared/world";
import { isoToTile } from "./coordinates";
import { CAT_LAYOUT, OFFICE_OCCUPANCY, WORKSTATIONS } from "./layout";
import {
  planCatWalk,
  walkFacingAt,
  walkPositionAt,
  type GridWalk
} from "./motion";
import { tilesEqual } from "./occupancy";
import { mixSeed, nextRandom, normalizeSeed } from "./random";

/**
 * The cat's seven-state machine.
 *
 * Snapshot semantics:
 *   - `wandering` is also the walking / deciding state. A destination's
 *     activity state is entered only when the cat arrives.
 *   - All other states are timed. Their deadline is kept internally so the
 *     exact transition time is independent of the tick interval.
 *
 * The cat is simulated from its own random stream and its own deadlines. It
 * receives employee snapshots read-only and never returns employee changes:
 * there is no path from a cat decision to a session event or task state.
 */

export const CAT_HUNGER_PERIOD_MS = 72_000;
export const CAT_SLEEP_PERIOD_MS = 55_000;
export const CAT_HUNGER_THRESHOLD = 0.68;
export const CAT_SLEEP_THRESHOLD = 0.78;

const INITIAL_HUNGER = 0.22;
const INITIAL_SLEEPNESS = 0;
const INITIAL_SLEEP_MIN_MS = 5_000;
const INITIAL_SLEEP_MAX_MS = 8_000;
const SLEEP_MIN_MS = 8_000;
const SLEEP_MAX_MS = 13_000;
const EAT_MIN_MS = 3_500;
const EAT_MAX_MS = 5_500;
const WATCH_MIN_MS = 1_200;
const WATCH_MAX_MS = 2_600;
const KEYBOARD_MIN_MS = 4_000;
const KEYBOARD_MAX_MS = 7_000;
const KNOCK_MIN_MS = 900;
const KNOCK_MAX_MS = 1_400;
const IGNORE_MIN_MS = 4_000;
const IGNORE_MAX_MS = 8_000;
const KNOCK_COOLDOWN_MS = 45_000;

const WATCH_CHANCE = 0.62;
const KEYBOARD_CHANCE = 0.68;
const KNOCK_CHANCE = 0.32;
const IGNORE_CHANCE = 0.28;

const CAT_SEED_SALT = 0x43415431;
const MAX_TRANSITIONS_PER_TICK = 512;

export type CatGoal =
  | { readonly kind: "roam" }
  | { readonly kind: "eat" }
  | { readonly kind: "sleep" }
  | { readonly kind: "watch"; readonly employeeId: EmployeeId }
  | { readonly kind: "keyboard"; readonly employeeId: EmployeeId }
  | { readonly kind: "knock"; readonly furnitureId: string }
  | { readonly kind: "ignore" };

export interface CatWalkState {
  readonly walk: GridWalk;
  readonly goal: CatGoal;
}

/** Internal, non-rendered cat state. Only the derived CatSnapshot is public. */
export interface CatRuntime {
  readonly state: CatState;
  readonly rngState: number;
  readonly hunger: number;
  readonly sleepiness: number;
  readonly driveAt: number;
  /** Deadline of the current timed state; null while wandering. */
  readonly stateUntil: number | null;
  readonly watchingEmployeeId: EmployeeId | null;
  readonly knockTargetId: string | null;
  readonly cooldowns: Readonly<Record<string, number>>;
  readonly walk: CatWalkState | null;
}

export interface CatAdvanceResult {
  readonly snapshot: CatSnapshot;
  readonly runtime: CatRuntime;
}

interface CatDraft {
  state: CatState;
  rngState: number;
  hunger: number;
  sleepiness: number;
  driveAt: number;
  stateUntil: number | null;
  watchingEmployeeId: EmployeeId | null;
  knockTargetId: string | null;
  cooldowns: Record<string, number>;
  walk: CatWalkState | null;
  position: IsoPoint;
  facing: IsoDirection;
}

function createDraft(prev: CatSnapshot, runtime: CatRuntime): CatDraft {
  return {
    state: runtime.state,
    rngState: runtime.rngState,
    hunger: runtime.hunger,
    sleepiness: runtime.sleepiness,
    driveAt: runtime.driveAt,
    stateUntil: runtime.stateUntil,
    watchingEmployeeId: runtime.watchingEmployeeId,
    knockTargetId: runtime.knockTargetId,
    cooldowns: { ...runtime.cooldowns },
    walk: runtime.walk,
    position: { ...prev.position },
    facing: prev.facing
  };
}

function toRuntime(draft: CatDraft): CatRuntime {
  return {
    state: draft.state,
    rngState: draft.rngState,
    hunger: draft.hunger,
    sleepiness: draft.sleepiness,
    driveAt: draft.driveAt,
    stateUntil: draft.stateUntil,
    watchingEmployeeId: draft.watchingEmployeeId,
    knockTargetId: draft.knockTargetId,
    cooldowns: draft.cooldowns,
    walk: draft.walk
  };
}

function draw(draft: CatDraft): number {
  const step = nextRandom(draft.rngState);
  draft.rngState = step.state;
  return step.value;
}

function drawDuration(draft: CatDraft, min: number, max: number): number {
  return Math.round(min + (max - min) * draw(draft));
}

function drawChance(draft: CatDraft, probability: number): boolean {
  return draw(draft) < probability;
}

function drawIndex(draft: CatDraft, length: number): number {
  return Math.min(length - 1, Math.floor(draw(draft) * length));
}

function checkpointDrives(draft: CatDraft, at: number): void {
  const elapsed = Math.max(0, at - draft.driveAt);
  draft.hunger = Math.min(1, draft.hunger + elapsed / CAT_HUNGER_PERIOD_MS);
  draft.sleepiness = Math.min(1, draft.sleepiness + elapsed / CAT_SLEEP_PERIOD_MS);
  draft.driveAt = at;
}

function isAtWork(
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>,
  employeeId: EmployeeId
): boolean {
  const employee = employees[employeeId];
  return employee.sessionState === "working" && employee.activity === "working";
}

function startIgnoring(draft: CatDraft, at: number): void {
  draft.state = "ignoring-everyone";
  draft.walk = null;
  draft.watchingEmployeeId = null;
  draft.knockTargetId = null;
  draft.stateUntil = at + drawDuration(draft, IGNORE_MIN_MS, IGNORE_MAX_MS);
}

/**
 * Enter the state implied by a goal at the spot the cat has reached.
 * For a roaming goal the cat immediately makes another once-only decision.
 */
function arriveGoal(
  draft: CatDraft,
  goal: CatGoal,
  at: number,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>
): void {
  draft.walk = null;
  draft.stateUntil = null;
  draft.watchingEmployeeId = null;
  draft.knockTargetId = null;

  switch (goal.kind) {
    case "roam":
      draft.state = "wandering";
      chooseNextGoal(draft, employees, at);
      break;
    case "eat":
      draft.state = "eating";
      draft.stateUntil = at + drawDuration(draft, EAT_MIN_MS, EAT_MAX_MS);
      break;
    case "sleep":
      draft.state = "sleeping";
      draft.stateUntil = at + drawDuration(draft, SLEEP_MIN_MS, SLEEP_MAX_MS);
      break;
    case "watch":
      draft.state = "watching-agents";
      draft.watchingEmployeeId = goal.employeeId;
      draft.stateUntil = at + drawDuration(draft, WATCH_MIN_MS, WATCH_MAX_MS);
      break;
    case "keyboard":
      draft.state = "sitting-on-keyboard";
      draft.stateUntil = at + drawDuration(draft, KEYBOARD_MIN_MS, KEYBOARD_MAX_MS);
      break;
    case "knock":
      draft.state = "knocking-things-over";
      draft.knockTargetId = goal.furnitureId;
      draft.stateUntil = at + drawDuration(draft, KNOCK_MIN_MS, KNOCK_MAX_MS);
      break;
    case "ignore":
      draft.state = "ignoring-everyone";
      draft.stateUntil = at + drawDuration(draft, IGNORE_MIN_MS, IGNORE_MAX_MS);
      break;
  }
}

/**
 * Start moving toward a goal, or enter it immediately if the cat is already
 * there. Returns false without touching the draft when no route exists.
 */
function goToGoal(
  draft: CatDraft,
  goal: CatGoal,
  destination: GridPoint,
  at: number,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>
): boolean {
  const plan = planCatWalk(OFFICE_OCCUPANCY, draft.position, destination, at);
  if (plan.kind === "unreachable") return false;
  if (plan.kind === "already-there") {
    arriveGoal(draft, goal, at, employees);
    return true;
  }
  draft.walk = { walk: plan.walk, goal };
  draft.state = "wandering";
  draft.stateUntil = null;
  draft.watchingEmployeeId = null;
  draft.knockTargetId = null;
  return true;
}

function trySleepSpot(
  draft: CatDraft,
  at: number,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>
): boolean {
  const spots = CAT_LAYOUT.sleepSpots;
  if (spots.length === 0) return false;
  const start = drawIndex(draft, spots.length);
  for (let offset = 0; offset < spots.length; offset += 1) {
    const spot = spots[(start + offset) % spots.length];
    if (spot === undefined) continue;
    if (goToGoal(draft, { kind: "sleep" }, spot, at, employees)) return true;
  }
  return false;
}

function tryWander(
  draft: CatDraft,
  at: number,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>
): boolean {
  const spots = CAT_LAYOUT.wanderSpots;
  if (spots.length === 0) return false;
  const current = isoToTile(draft.position);
  const start = drawIndex(draft, spots.length);
  for (let offset = 0; offset < spots.length; offset += 1) {
    const spot = spots[(start + offset) % spots.length];
    if (spot === undefined || tilesEqual(spot, current)) continue;
    if (goToGoal(draft, { kind: "roam" }, spot, at, employees)) return true;
  }
  return false;
}

/**
 * The only place ordinary random choices are made: after a state or deadline
 * has finished. Priorities are drives first, then work opportunities, then a
 * weighted idle choice. Randomness is never sampled per rendered frame.
 */
function chooseNextGoal(
  draft: CatDraft,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>,
  at: number
): void {
  draft.state = "wandering";
  draft.walk = null;
  draft.stateUntil = null;
  draft.watchingEmployeeId = null;
  draft.knockTargetId = null;
  checkpointDrives(draft, at);

  if (
    draft.hunger >= CAT_HUNGER_THRESHOLD &&
    goToGoal(draft, { kind: "eat" }, CAT_LAYOUT.bowlTile, at, employees)
  ) {
    return;
  }

  if (draft.sleepiness >= CAT_SLEEP_THRESHOLD && trySleepSpot(draft, at, employees)) {
    return;
  }

  const working = EMPLOYEE_IDS.filter((id) => isAtWork(employees, id));
  if (working.length > 0 && drawChance(draft, WATCH_CHANCE)) {
    const employeeId = working[drawIndex(draft, working.length)];
    if (
      employeeId !== undefined &&
      goToGoal(
        draft,
        { kind: "watch", employeeId },
        WORKSTATIONS[employeeId].watch,
        at,
        employees
      )
    ) {
      return;
    }
  }

  const ready = CAT_LAYOUT.pushables.filter(
    (pushable) => (draft.cooldowns[pushable.furnitureId] ?? 0) <= at
  );
  if (ready.length > 0 && drawChance(draft, KNOCK_CHANCE)) {
    const pushable = ready[drawIndex(draft, ready.length)];
    if (
      pushable !== undefined &&
      goToGoal(
        draft,
        { kind: "knock", furnitureId: pushable.furnitureId },
        pushable.spot,
        at,
        employees
      )
    ) {
      return;
    }
  }

  if (drawChance(draft, IGNORE_CHANCE)) {
    startIgnoring(draft, at);
    return;
  }

  if (tryWander(draft, at, employees)) return;
  startIgnoring(draft, at);
}

function completeTimedState(
  draft: CatDraft,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>,
  at: number
): void {
  const finished = draft.state;
  draft.stateUntil = null;

  switch (finished) {
    case "sleeping":
      checkpointDrives(draft, at);
      draft.sleepiness = 0;
      draft.state = "wandering";
      chooseNextGoal(draft, employees, at);
      break;

    case "eating":
      checkpointDrives(draft, at);
      draft.hunger = 0.06;
      draft.state = "wandering";
      chooseNextGoal(draft, employees, at);
      break;

    case "watching-agents": {
      const watched = draft.watchingEmployeeId;
      draft.watchingEmployeeId = null;
      draft.state = "wandering";
      checkpointDrives(draft, at);
      if (watched !== null && isAtWork(employees, watched) && drawChance(draft, KEYBOARD_CHANCE)) {
        if (
          goToGoal(
            draft,
            { kind: "keyboard", employeeId: watched },
            WORKSTATIONS[watched].keyboard,
            at,
            employees
          )
        ) {
          break;
        }
      }
      chooseNextGoal(draft, employees, at);
      break;
    }

    case "sitting-on-keyboard":
      checkpointDrives(draft, at);
      draft.state = "wandering";
      chooseNextGoal(draft, employees, at);
      break;

    case "knocking-things-over": {
      checkpointDrives(draft, at);
      const target = draft.knockTargetId;
      if (target !== null) {
        draft.cooldowns = { ...draft.cooldowns, [target]: at + KNOCK_COOLDOWN_MS };
      }
      draft.knockTargetId = null;
      draft.state = "wandering";
      chooseNextGoal(draft, employees, at);
      break;
    }

    case "ignoring-everyone":
      checkpointDrives(draft, at);
      draft.state = "wandering";
      chooseNextGoal(draft, employees, at);
      break;

    default:
      draft.state = "wandering";
      chooseNextGoal(draft, employees, at);
      break;
  }
}

function arriveFromWalk(
  draft: CatDraft,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>,
  at: number
): void {
  const active = draft.walk;
  if (active === null) return;
  const { walk, goal } = active;
  draft.position = { x: walk.destination.x, y: walk.destination.y, z: 0 };
  draft.facing = walkFacingAt(walk, walk.arrivalAt) ?? draft.facing;
  draft.walk = null;
  draft.stateUntil = null;
  draft.watchingEmployeeId = null;
  draft.knockTargetId = null;
  arriveGoal(draft, goal, at, employees);
}

/**
 * A watched employee leaving, or a watched/occupied workstation no longer
 * being worked at, invalidates the current target. This is the first check on
 * every advance, before timers and arrivals (architecture decision order).
 */
function invalidateTargets(
  draft: CatDraft,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>,
  now: number
): boolean {
  if (draft.walk !== null) {
    const goal = draft.walk.goal;
    if (goal.kind === "watch" && !isAtWork(employees, goal.employeeId)) {
      const active = draft.walk.walk;
      draft.position = walkPositionAt(active, now);
      draft.facing = walkFacingAt(active, now) ?? draft.facing;
      draft.walk = null;
      draft.state = "wandering";
      draft.stateUntil = null;
      draft.watchingEmployeeId = null;
      draft.knockTargetId = null;
      chooseNextGoal(draft, employees, now);
      return true;
    }
    return false;
  }

  if (
    draft.state === "watching-agents" &&
    (draft.watchingEmployeeId === null || !isAtWork(employees, draft.watchingEmployeeId))
  ) {
    draft.watchingEmployeeId = null;
    draft.state = "wandering";
    draft.stateUntil = null;
    chooseNextGoal(draft, employees, now);
    return true;
  }

  return false;
}

function samePoint(a: IsoPoint, b: IsoPoint): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function sameTarget(a: GridPoint | null, b: GridPoint | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y;
}

export function createInitialCatState(
  now: number,
  seed: number
): { readonly snapshot: CatSnapshot; readonly runtime: CatRuntime } {
  const step = nextRandom(mixSeed(normalizeSeed(seed), CAT_SEED_SALT));
  const sleepMs =
    INITIAL_SLEEP_MIN_MS +
    Math.floor(step.value * (INITIAL_SLEEP_MAX_MS - INITIAL_SLEEP_MIN_MS + 1));
  const runtime: CatRuntime = {
    state: "sleeping",
    rngState: step.state,
    hunger: INITIAL_HUNGER,
    sleepiness: INITIAL_SLEEPNESS,
    driveAt: now,
    stateUntil: now + sleepMs,
    watchingEmployeeId: null,
    knockTargetId: null,
    cooldowns: {},
    walk: null
  };
  const tile = CAT_LAYOUT.initialTile;
  return {
    runtime,
    snapshot: {
      state: "sleeping",
      position: { x: tile.x, y: tile.y, z: 0 },
      tile: { x: tile.x, y: tile.y },
      target: null,
      facing: "se"
    }
  };
}

/**
 * Advance the cat's state machine to `now`, exactly processing every deadline
 * and arrival that fell due since the previous tick. Decisions use the due
 * time, not the tick time, so the logical state sequence does not depend on
 * how often ticks happen. The returned snapshot is `prev` when nothing
 * visible changed.
 */
export function advanceCat(
  prev: CatSnapshot,
  runtime: CatRuntime,
  now: number,
  employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>
): CatAdvanceResult {
  const draft = createDraft(prev, runtime);

  for (let iteration = 0; iteration < MAX_TRANSITIONS_PER_TICK; iteration += 1) {
    if (invalidateTargets(draft, employees, now)) continue;

    if (draft.stateUntil !== null && draft.stateUntil <= now) {
      const deadline = draft.stateUntil;
      completeTimedState(draft, employees, deadline);
      continue;
    }

    if (draft.walk !== null && draft.walk.walk.arrivalAt <= now) {
      const arrival = draft.walk.walk.arrivalAt;
      arriveFromWalk(draft, employees, arrival);
      continue;
    }

    if (draft.walk === null && draft.state === "wandering") {
      chooseNextGoal(draft, employees, now);
      continue;
    }

    break;
  }

  // Defensive fallback for a pathological transition chain: never leave the
  // snapshot in a non-timed wandering state without a destination.
  if (draft.walk === null && draft.state === "wandering") {
    startIgnoring(draft, now);
  }

  const position = draft.walk === null ? draft.position : walkPositionAt(draft.walk.walk, now);
  const facing =
    draft.walk === null
      ? draft.facing
      : (walkFacingAt(draft.walk.walk, now) ?? draft.facing);
  const tile = isoToTile(position);
  const target = draft.walk === null ? null : draft.walk.walk.destination;

  const changed =
    prev.state !== draft.state ||
    prev.facing !== facing ||
    !samePoint(prev.position, position) ||
    prev.tile.x !== tile.x ||
    prev.tile.y !== tile.y ||
    !sameTarget(prev.target, target);

  const snapshot: CatSnapshot = changed
    ? { state: draft.state, position, tile, target, facing }
    : prev;

  return { snapshot, runtime: toRuntime(draft) };
}
