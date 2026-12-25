import {
  ISO_ELEVATION,
  ISO_TILE_HEIGHT,
  ISO_TILE_WIDTH
} from "../../../shared/world";
import type {
  GridPoint,
  IsoDirection,
  IsoPoint,
  ScreenPoint
} from "../../../shared/world";

/**
 * Isometric coordinates.
 *
 * Grid space (x, y) is the logical tile grid. The origin tile (0, 0) is the
 * back corner of the office; +x goes to the screen lower-right, +y to the
 * screen lower-left. `IsoPoint` is continuous grid space: fractional x/y for
 * walking interpolation and z in elevation units (one unit = ISO_ELEVATION px).
 * Screen space is measured in CSS pixels from the supplied origin.
 *
 * Every conversion here is a pure function and reads the shared ISO_* values,
 * so the world, tests and renderer can never drift apart.
 */

export const ISO_HALF_TILE_WIDTH = ISO_TILE_WIDTH / 2;
export const ISO_HALF_TILE_HEIGHT = ISO_TILE_HEIGHT / 2;

/** Screen position of the grid origin (0, 0, 0) when no origin is supplied. */
export const DEFAULT_ISO_ORIGIN: ScreenPoint = { x: 0, y: 0 };

function normalizedZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * Project a logical grid point (optionally elevated, i.e. an IsoPoint) to the
 * screen. Returns the ground contact point of the tile centre, never the
 * top-left corner of a sprite.
 *
 *   screenX = origin.x + (x - y) * 32
 *   screenY = origin.y + (x + y) * 16 - z * 32
 */
export function gridToScreen(
  point: GridPoint | IsoPoint,
  origin: ScreenPoint = DEFAULT_ISO_ORIGIN
): ScreenPoint {
  const z = "z" in point ? point.z : 0;
  return {
    x: origin.x + (point.x - point.y) * ISO_HALF_TILE_WIDTH,
    y: origin.y + (point.x + point.y) * ISO_HALF_TILE_HEIGHT - z * ISO_ELEVATION
  };
}

/**
 * Inverse projection on the z = 0 ground plane without rounding.
 * Useful for picking and for interpolating points derived from the pointer.
 */
export function screenToGridContinuous(
  point: ScreenPoint,
  origin: ScreenPoint = DEFAULT_ISO_ORIGIN
): GridPoint {
  const sx = (point.x - origin.x) / ISO_HALF_TILE_WIDTH;
  const sy = (point.y - origin.y) / ISO_HALF_TILE_HEIGHT;
  return {
    x: normalizedZero((sx + sy) / 2),
    y: normalizedZero((sy - sx) / 2)
  };
}

/**
 * Inverse projection to the nearest integer tile on the z = 0 ground plane.
 * Screen-space inverse projection cannot recover elevation; callers that need
 * the last pixel-exact ground position should use `screenToGridContinuous`.
 * Map bounds are intentionally not enforced here.
 */
export function screenToGrid(
  point: ScreenPoint,
  origin: ScreenPoint = DEFAULT_ISO_ORIGIN
): GridPoint {
  const continuous = screenToGridContinuous(point, origin);
  const x = Math.round(continuous.x);
  const y = Math.round(continuous.y);
  return { x: normalizedZero(x), y: normalizedZero(y) };
}

/** Convert a continuous grid position to its logical tile (round to nearest). */
export function isoToTile(point: GridPoint | IsoPoint): GridPoint {
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  return { x: normalizedZero(x), y: normalizedZero(y) };
}

/** Convert a tile point to a ground-level continuous grid position. */
export function tileToIso(tile: GridPoint): IsoPoint {
  return { x: tile.x, y: tile.y, z: 0 };
}

/**
 * Pick one of the four pixel-art facings for a movement vector in grid space.
 * The screen quadrant decides the facing, with pure screen-horizontal and
 * screen-vertical vectors falling back to their dominant screen axis. The
 * four axis steps map to the four iso facings:
 *   +x -> se, +y -> sw, -x -> nw, -y -> ne.
 * Returns null for a zero vector.
 */
export function isoDirectionFromDelta(dx: number, dy: number): IsoDirection | null {
  if (dx === 0 && dy === 0) return null;
  const screenX = (dx - dy) * ISO_HALF_TILE_WIDTH;
  const screenY = (dx + dy) * ISO_HALF_TILE_HEIGHT;

  if (screenX === 0) return screenY > 0 ? "sw" : "ne";
  if (screenY === 0) return screenX > 0 ? "se" : "nw";
  if (screenX > 0) return screenY > 0 ? "se" : "ne";
  return screenY > 0 ? "sw" : "nw";
}

/** Facing for a step between two grid points; null when both are the same. */
export function directionBetweenTiles(
  from: GridPoint,
  to: GridPoint
): IsoDirection | null {
  return isoDirectionFromDelta(to.x - from.x, to.y - from.y);
}

/**
 * Sort key for the painter's-algorithm pass.
 *
 * Entities are ordered by the front-most tile depth (x + y), then elevation z,
 * then by stable entity id. For multi-tile furniture supply the front-most
 * footprint tile as x/y (see `getFurnitureOcclusionEntry`). Lower values are
 * drawn first (farther from the viewer).
 */
export interface OcclusionEntry {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z?: number;
}

export function occlusionDepth(tile: GridPoint): number {
  return tile.x + tile.y;
}

/** Negative when `a` is drawn before (behind) `b`. Never relies on array order. */
export function compareOcclusion(a: OcclusionEntry, b: OcclusionEntry): number {
  const depthDelta = a.x + a.y - (b.x + b.y);
  if (depthDelta !== 0) return depthDelta;

  const zDelta = (a.z ?? 0) - (b.z ?? 0);
  if (zDelta !== 0) return zDelta;

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Return a new array sorted for drawing; the input is not mutated. */
export function sortByOcclusion<T extends OcclusionEntry>(entries: readonly T[]): T[] {
  return [...entries].sort(compareOcclusion);
}
