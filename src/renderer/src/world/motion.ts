import type {
  EmployeeId,
  GridPoint,
  IsoDirection,
  IsoPoint
} from "../../../shared/world";
import { isoDirectionFromDelta, isoToTile } from "./coordinates";
import {
  isEmployeePassable,
  isInsideMap,
  tileKey,
  type OfficeOccupancy
} from "./occupancy";

/**
 * Grid walking shared by employees and the cat.
 *
 * A walk is fully described by its origin, waypoint list and start time. Its
 * position at any time is derived by interpolation, so the simulation needs no
 * per-frame mutable path cursor and large time jumps cannot skip arrival
 * handling. Plan a new walk whenever the goal changes; replacing the old walk
 * invalidates every pending arrival by construction.
 */

export const EMPLOYEE_STEP_MS = 380;
export const CAT_STEP_MS = 520;

export interface GridWalk {
  readonly origin: IsoPoint;
  /** Waypoints after the starting tile; the last element is the destination. */
  readonly path: readonly GridPoint[];
  readonly startedAt: number;
  readonly msPerTile: number;
  /** Duration of the (possibly fractional) first segment, in ms. */
  readonly firstSegmentMs: number;
  /** Absolute simulation time at which the last waypoint is reached. */
  readonly arrivalAt: number;
  readonly destination: GridPoint;
}

export type EmployeeMotionPurpose = "workstation" | "rest";

export interface EmployeeMotion {
  readonly walk: GridWalk;
  readonly purpose: EmployeeMotionPurpose;
}

export type WalkPlan =
  | { readonly kind: "walk"; readonly walk: GridWalk }
  | { readonly kind: "already-there" }
  | { readonly kind: "unreachable" };

const NEIGHBOURS: readonly GridPoint[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 }
];

function parseTileKey(key: string): GridPoint {
  const comma = key.indexOf(",");
  return {
    x: Number.parseInt(key.slice(0, comma), 10),
    y: Number.parseInt(key.slice(comma + 1), 10)
  };
}

function breadthFirstPath(
  occupancy: OfficeOccupancy,
  from: GridPoint,
  to: GridPoint,
  passable: (tile: GridPoint) => boolean
): GridPoint[] | null {
  const map = occupancy.map;
  if (!isInsideMap(map, from) || !isInsideMap(map, to)) return null;
  if (!passable(to)) return null;
  if (from.x === to.x && from.y === to.y) return [];

  const startKey = tileKey(from);
  const goalKey = tileKey(to);
  const parents = new Map<string, GridPoint | null>([[startKey, null]]);
  const queue: GridPoint[] = [from];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (current === undefined) break;

    for (const delta of NEIGHBOURS) {
      const next: GridPoint = { x: current.x + delta.x, y: current.y + delta.y };
      const key = tileKey(next);
      if (parents.has(key) || !passable(next)) continue;

      parents.set(key, current);
      if (key === goalKey) {
        const path: GridPoint[] = [];
        let cursor: string | null = goalKey;
        while (cursor !== null && cursor !== startKey) {
          path.push(parseTileKey(cursor));
          const parent: GridPoint | null = parents.get(cursor) ?? null;
          cursor = parent === null ? null : tileKey(parent);
        }
        path.reverse();
        return path;
      }
      queue.push(next);
    }
  }

  return null;
}

/**
 * Shortest 4-neighbour path (excluding the start tile, including the goal).
 * Neighbour order is fixed, so equal-length routes are deterministic. An
 * employee may enter their own seat tile; all other blocking footprints and
 * every out-of-bounds tile are refused.
 */
export function findEmployeePath(
  occupancy: OfficeOccupancy,
  from: GridPoint,
  to: GridPoint,
  employeeId: EmployeeId
): GridPoint[] | null {
  return breadthFirstPath(occupancy, from, to, (tile) =>
    isEmployeePassable(occupancy, tile, employeeId)
  );
}

/**
 * Cat routes may cross chair tiles and may finish on a blocked "cat target"
 * such as the sofa, cat bed, bowl or keyboard desk tile. Other blocking tiles
 * remain off limits in the middle of a route.
 */
export function findCatPath(
  occupancy: OfficeOccupancy,
  from: GridPoint,
  to: GridPoint
): GridPoint[] | null {
  if (!isInsideMap(occupancy.map, to)) return null;
  const goalKey = tileKey(to);
  return breadthFirstPath(occupancy, from, to, (tile) => {
    if (!isInsideMap(occupancy.map, tile)) return false;
    const key = tileKey(tile);
    if (!occupancy.blockedTiles.has(key)) return true;
    if (occupancy.seatByTile[key] !== undefined) return true;
    return key === goalKey;
  });
}

function buildWalk(
  origin: IsoPoint,
  path: readonly GridPoint[],
  startedAt: number,
  msPerTile: number
): GridWalk {
  const first = path[0];
  const destination = path[path.length - 1];
  if (first === undefined || destination === undefined) {
    throw new Error("GridWalk 至少需要一个路径点");
  }
  const firstDistance = Math.abs(origin.x - first.x) + Math.abs(origin.y - first.y);
  const firstSegmentMs = firstDistance * msPerTile;
  return {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    path,
    startedAt,
    msPerTile,
    firstSegmentMs,
    arrivalAt: startedAt + firstSegmentMs + (path.length - 1) * msPerTile,
    destination: { x: destination.x, y: destination.y }
  };
}

function planWalk(
  occupancy: OfficeOccupancy,
  from: IsoPoint,
  destination: GridPoint,
  startedAt: number,
  msPerTile: number,
  findPath: (fromTile: GridPoint, toTile: GridPoint) => GridPoint[] | null
): WalkPlan {
  const fromTile = isoToTile(from);
  if (!isInsideMap(occupancy.map, fromTile) || !isInsideMap(occupancy.map, destination)) {
    return { kind: "unreachable" };
  }

  const atCentre = from.x === fromTile.x && from.y === fromTile.y;
  if (fromTile.x === destination.x && fromTile.y === destination.y) {
    if (atCentre) return { kind: "already-there" };
    // Interrupted mid-step: finish the partial step to the tile centre.
    return {
      kind: "walk",
      walk: buildWalk(from, [{ x: destination.x, y: destination.y }], startedAt, msPerTile)
    };
  }

  const path = findPath(fromTile, destination);
  if (path === null) return { kind: "unreachable" };

  const waypoints: GridPoint[] = atCentre
    ? path
    : [{ x: fromTile.x, y: fromTile.y }, ...path];
  return {
    kind: "walk",
    walk: buildWalk(from, waypoints, startedAt, msPerTile)
  };
}

/** Plan an employee walk (own seat allowed, blocking furniture avoided). */
export function planEmployeeWalk(
  occupancy: OfficeOccupancy,
  from: IsoPoint,
  destination: GridPoint,
  employeeId: EmployeeId,
  startedAt: number
): WalkPlan {
  return planWalk(occupancy, from, destination, startedAt, EMPLOYEE_STEP_MS, (a, b) =>
    findEmployeePath(occupancy, a, b, employeeId)
  );
}

/** Plan a cat walk (chairs and cat furniture goals allowed). */
export function planCatWalk(
  occupancy: OfficeOccupancy,
  from: IsoPoint,
  destination: GridPoint,
  startedAt: number
): WalkPlan {
  return planWalk(occupancy, from, destination, startedAt, CAT_STEP_MS, (a, b) =>
    findCatPath(occupancy, a, b)
  );
}

function lerpIso(from: IsoPoint, to: IsoPoint, t: number): IsoPoint {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    z: from.z + (to.z - from.z) * t
  };
}

function tileIso(tile: GridPoint): IsoPoint {
  return { x: tile.x, y: tile.y, z: 0 };
}

/** Position along a walk at `time`; clamps to the destination after arrival. */
export function walkPositionAt(walk: GridWalk, time: number): IsoPoint {
  const count = walk.path.length;
  const last = walk.path[count - 1];
  if (last === undefined) return walk.origin;

  const elapsed = time - walk.startedAt;
  if (elapsed <= 0) return walk.origin;
  if (elapsed >= walk.arrivalAt - walk.startedAt) return tileIso(last);

  const first = walk.path[0];
  if (first === undefined) return walk.origin;

  if (elapsed < walk.firstSegmentMs) {
    return lerpIso(walk.origin, tileIso(first), elapsed / walk.firstSegmentMs);
  }

  const remaining = elapsed - walk.firstSegmentMs;
  const completedSegments = Math.floor(remaining / walk.msPerTile);
  const index = Math.min(count - 1, completedSegments + 1);
  const previous = walk.path[index - 1];
  const next = walk.path[index];
  if (previous === undefined || next === undefined) return tileIso(last);
  const t = (remaining - (index - 1) * walk.msPerTile) / walk.msPerTile;
  return lerpIso(tileIso(previous), tileIso(next), Math.min(1, Math.max(0, t)));
}

/** Facing of the segment in progress at `time` (final facing after arrival). */
export function walkFacingAt(walk: GridWalk, time: number): IsoDirection | null {
  const count = walk.path.length;
  const first = walk.path[0];
  if (count === 0 || first === undefined) return null;
  const elapsed = time - walk.startedAt;

  if (elapsed <= 0 || elapsed < walk.firstSegmentMs) {
    return isoDirectionFromDelta(first.x - walk.origin.x, first.y - walk.origin.y);
  }

  const total = walk.arrivalAt - walk.startedAt;
  let index: number;
  if (elapsed >= total) {
    index = count - 1;
  } else {
    const remaining = elapsed - walk.firstSegmentMs;
    index = Math.min(count - 1, Math.floor(remaining / walk.msPerTile) + 1);
  }
  if (index <= 0) {
    return isoDirectionFromDelta(first.x - walk.origin.x, first.y - walk.origin.y);
  }
  const previous = walk.path[index - 1];
  const next = walk.path[index];
  if (previous === undefined || next === undefined) return null;
  return isoDirectionFromDelta(next.x - previous.x, next.y - previous.y);
}
