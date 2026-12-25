import type {
  EmployeeId,
  FurnitureKind,
  FurniturePlacement,
  GridPoint,
  OfficeMap
} from "../../../shared/world";
import type { OcclusionEntry } from "./coordinates";

/** A stable, allocation-free key for a tile lookup. */
export function tileKey(tile: GridPoint): string {
  return `${tile.x},${tile.y}`;
}

/** Tile equality without relying on object identity. */
export function tilesEqual(a: GridPoint, b: GridPoint): boolean {
  return a.x === b.x && a.y === b.y;
}

/** Bounds are inclusive of 0..columns-1 and 0..rows-1 and require integer tiles. */
export function isInsideMap(map: OfficeMap, tile: GridPoint): boolean {
  return (
    Number.isInteger(tile.x) &&
    Number.isInteger(tile.y) &&
    tile.x >= 0 &&
    tile.y >= 0 &&
    tile.x < map.columns &&
    tile.y < map.rows
  );
}

/**
 * Rugs, wall windows and the doorway lie on the floor plane and never block
 * movement. Every other furniture kind occupies its footprint.
 */
export function isBlockingFurnitureKind(kind: FurnitureKind): boolean {
  switch (kind) {
    case "rug":
    case "window":
    case "door":
      return false;
    default:
      return true;
  }
}

/**
 * Footprint tiles in row-major order, starting at placement.position.
 * `footprint.width` runs along +x and `footprint.depth` along +y. Rotation is
 * a visual attribute; it does not change the logical footprint in V0.0-A.
 */
export function getFootprintTiles(placement: FurniturePlacement): GridPoint[] {
  const tiles: GridPoint[] = [];
  for (let dy = 0; dy < placement.footprint.depth; dy += 1) {
    for (let dx = 0; dx < placement.footprint.width; dx += 1) {
      tiles.push({ x: placement.position.x + dx, y: placement.position.y + dy });
    }
  }
  return tiles;
}

/** Front-most tile (largest x + y) of a placement, used as its sort depth. */
export function getFurnitureFrontTile(placement: FurniturePlacement): GridPoint {
  return {
    x: placement.position.x + placement.footprint.width - 1,
    y: placement.position.y + placement.footprint.depth - 1
  };
}

/**
 * Bottom-centre anchor for a furniture sprite, expressed in continuous grid
 * space. Project it with gridToScreen to obtain the screen anchor.
 */
export function getFurnitureAnchor(placement: FurniturePlacement): GridPoint {
  return {
    x: placement.position.x + (placement.footprint.width - 1) / 2,
    y: placement.position.y + (placement.footprint.depth - 1) / 2
  };
}

/**
 * Occlusion sort key for furniture. The front-most footprint tile gives the
 * largest x + y, so an employee standing behind a desk is drawn first.
 */
export function getFurnitureOcclusionEntry(placement: FurniturePlacement): OcclusionEntry {
  const front = getFurnitureFrontTile(placement);
  return { id: placement.id, x: front.x, y: front.y, z: 0 };
}

export interface TileOccupancy {
  readonly tile: GridPoint;
  readonly furnitureIds: readonly string[];
  /** True when at least one blocking furniture footprint covers this tile. */
  readonly blocked: boolean;
  /** The employee allowed to use this tile as a workstation seat, if any. */
  readonly seatFor: EmployeeId | null;
}

export interface OfficeOccupancyOptions {
  /** Maps a chair placement id to the employee who owns that seat. */
  readonly seatByFurnitureId?: Readonly<Record<string, EmployeeId>>;
}

/**
 * Precomputed occupancy lookup for one immutable OfficeMap. Build it once per
 * map (OFFICE_OCCUPANCY does this for the bundled office) and pass it to the
 * path and layout helpers instead of re-reading every footprint.
 */
export interface OfficeOccupancy {
  readonly map: OfficeMap;
  readonly seatByTile: Readonly<Record<string, EmployeeId>>;
  readonly seatByFurnitureId: Readonly<Record<string, EmployeeId>>;
  readonly furnitureById: Readonly<Record<string, FurniturePlacement>>;
  readonly furnitureByTile: Readonly<Record<string, readonly string[]>>;
  readonly blockedTiles: ReadonlySet<string>;
}

export function createOccupancy(
  map: OfficeMap,
  options: OfficeOccupancyOptions = {}
): OfficeOccupancy {
  const seatByFurnitureId = options.seatByFurnitureId ?? {};
  const furnitureById: Record<string, FurniturePlacement> = {};
  const furnitureByTile: Record<string, string[]> = {};
  const seatByTile: Record<string, EmployeeId> = {};
  const blockedTiles = new Set<string>();

  for (const placement of map.furniture) {
    if (furnitureById[placement.id] !== undefined) {
      throw new Error(`家具 ID 重复：${placement.id}`);
    }
    furnitureById[placement.id] = placement;
    const blocking = isBlockingFurnitureKind(placement.kind);
    const seatOwner = seatByFurnitureId[placement.id] ?? null;

    for (const tile of getFootprintTiles(placement)) {
      const key = tileKey(tile);
      const ids = furnitureByTile[key];
      if (ids === undefined) {
        furnitureByTile[key] = [placement.id];
      } else {
        ids.push(placement.id);
      }
      if (blocking) {
        blockedTiles.add(key);
      }
      if (seatOwner !== null) {
        seatByTile[key] = seatOwner;
      }
    }
  }

  return {
    map,
    seatByTile,
    seatByFurnitureId: { ...seatByFurnitureId },
    furnitureById,
    furnitureByTile,
    blockedTiles
  };
}

/** Detailed occupancy of one tile; empty for a free tile. */
export function getTileOccupancy(occupancy: OfficeOccupancy, tile: GridPoint): TileOccupancy {
  const key = tileKey(tile);
  return {
    tile: { x: tile.x, y: tile.y },
    furnitureIds: occupancy.furnitureByTile[key] ?? [],
    blocked: occupancy.blockedTiles.has(key),
    seatFor: occupancy.seatByTile[key] ?? null
  };
}

/** Raw occupancy ids at a tile, empty when nothing is placed there. */
export function getFurnitureIdsAt(occupancy: OfficeOccupancy, tile: GridPoint): readonly string[] {
  return occupancy.furnitureByTile[tileKey(tile)] ?? [];
}

/** True when the tile is in bounds and free of blocking furniture. */
export function isOpenTile(occupancy: OfficeOccupancy, tile: GridPoint): boolean {
  if (!isInsideMap(occupancy.map, tile)) return false;
  return !occupancy.blockedTiles.has(tileKey(tile));
}

/** True for a tile an employee may stand on, allowing their own chair. */
export function isEmployeePassable(
  occupancy: OfficeOccupancy,
  tile: GridPoint,
  employeeId: EmployeeId
): boolean {
  if (!isInsideMap(occupancy.map, tile)) return false;
  const key = tileKey(tile);
  if (!occupancy.blockedTiles.has(key)) return true;
  return occupancy.seatByTile[key] === employeeId;
}
