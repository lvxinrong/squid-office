import type {
  EmployeeId,
  FurnitureKind,
  FurniturePlacement,
  FurnitureRotation,
  GridPoint,
  IsoDirection,
  OfficeMap
} from "../../../shared/world";
import { createOccupancy, type OfficeOccupancy } from "./occupancy";

/**
 * Static description of the single V0.0-A office: map, workstations, rest
 * spots, room record and the cat's furniture targets.
 *
 * `WorldSnapshot` has no room/workstation fields (see the shared contract), so
 * this layout is the single source of truth for those concepts. The snapshot
 * carries the map and every mutable entity; the static layout is exported for
 * the scene, tests and any future integration that needs the missing detail.
 */

export const OFFICE_MAP_ID = "squid-office-main";
export const OFFICE_COLUMNS = 16;
export const OFFICE_ROWS = 12;
export const OFFICE_FLOOR_ASSET_KEY = "floor-wood";

export interface RoomDescriptor {
  readonly id: string;
  readonly name: string;
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly depth: number;
  };
}

export const OFFICE_ROOM: RoomDescriptor = {
  id: "main-office",
  name: "研究院办公室",
  bounds: { x: 0, y: 0, width: OFFICE_COLUMNS, depth: OFFICE_ROWS }
};

function furniture(
  id: string,
  kind: FurnitureKind,
  assetKey: string,
  x: number,
  y: number,
  width = 1,
  depth = 1,
  rotation: FurnitureRotation = 0
): FurniturePlacement {
  return {
    id,
    kind,
    assetKey,
    position: { x, y },
    footprint: { width, depth },
    rotation
  };
}

/**
 * Static furniture. `assetKey` values are stable lower-kebab identifiers; the
 * scene is expected to map every key below to a sprite (or its placeholder):
 *
 * floor-wood, desk-assistant, desk-researcher, desk-reviewer, chair-office,
 * sofa, bookshelf, plant-leafy, rug, window, door, lamp, cat-bed, cat-bowl,
 * wall-clock, mug, book-stack
 *
 * Windows, the door and the rug are decorative floor/wall layers and do not
 * block walking. Everything else occupies its footprint.
 */
export const OFFICE_FURNITURE: readonly FurniturePlacement[] = [
  furniture("desk-assistant", "desk", "desk-assistant", 4, 2, 2, 1),
  furniture("desk-researcher", "desk", "desk-researcher", 9, 2, 2, 1),
  furniture("desk-reviewer", "desk", "desk-reviewer", 9, 6, 2, 1),

  furniture("chair-assistant", "chair", "chair-office", 5, 3),
  furniture("chair-researcher", "chair", "chair-office", 10, 3),
  furniture("chair-reviewer", "chair", "chair-office", 10, 7),

  furniture("sofa", "sofa", "sofa", 2, 8, 2, 1),
  furniture("bookshelf", "bookshelf", "bookshelf", 0, 4, 1, 3),
  furniture("plant-left", "plant", "plant-leafy", 2, 5),
  furniture("plant-right", "plant", "plant-leafy", 13, 3),
  furniture("rug", "rug", "rug", 5, 5, 3, 2),
  furniture("window-left", "window", "window", 2, 0),
  furniture("window-right", "window", "window", 11, 0),
  furniture("door", "door", "door", 7, 0),
  furniture("lamp", "lamp", "lamp", 3, 2),
  furniture("cat-bed", "cat-bed", "cat-bed", 3, 10),
  furniture("cat-bowl", "cat-bowl", "cat-bowl", 5, 9),
  furniture("wall-clock", "decoration", "wall-clock", 1, 0),
  furniture("decor-mug", "decoration", "mug", 8, 4),
  furniture("decor-books", "decoration", "book-stack", 12, 5)
];

export const OFFICE_MAP: OfficeMap = {
  id: OFFICE_MAP_ID,
  columns: OFFICE_COLUMNS,
  rows: OFFICE_ROWS,
  floorAssetKey: OFFICE_FLOOR_ASSET_KEY,
  furniture: OFFICE_FURNITURE
};

export interface Workstation {
  readonly employeeId: EmployeeId;
  readonly deskId: string;
  readonly chairId: string;
  /** Logical tile where the employee sits (the chair tile). */
  readonly seat: GridPoint;
  /** Desk tile the cat may occupy to "sit on the keyboard". */
  readonly keyboard: GridPoint;
  /** Free floor tile next to the desk from which the cat watches. */
  readonly watch: GridPoint;
  /** Facing while seated; the desk is one tile towards -y ("ne"). */
  readonly facing: IsoDirection;
}

export const WORKSTATIONS: Readonly<Record<EmployeeId, Workstation>> = {
  assistant: {
    employeeId: "assistant",
    deskId: "desk-assistant",
    chairId: "chair-assistant",
    seat: { x: 5, y: 3 },
    keyboard: { x: 5, y: 2 },
    watch: { x: 6, y: 3 },
    facing: "ne"
  },
  researcher: {
    employeeId: "researcher",
    deskId: "desk-researcher",
    chairId: "chair-researcher",
    seat: { x: 10, y: 3 },
    keyboard: { x: 10, y: 2 },
    watch: { x: 10, y: 4 },
    facing: "ne"
  },
  reviewer: {
    employeeId: "reviewer",
    deskId: "desk-reviewer",
    chairId: "chair-reviewer",
    seat: { x: 10, y: 7 },
    keyboard: { x: 10, y: 6 },
    watch: { x: 10, y: 8 },
    facing: "ne"
  }
};

export const SEAT_OWNER_BY_FURNITURE_ID: Readonly<Record<string, EmployeeId>> = {
  "chair-assistant": "assistant",
  "chair-researcher": "researcher",
  "chair-reviewer": "reviewer"
};

export const OFFICE_OCCUPANCY: OfficeOccupancy = createOccupancy(OFFICE_MAP, {
  seatByFurnitureId: SEAT_OWNER_BY_FURNITURE_ID
});

export interface EmployeeProfile {
  readonly id: EmployeeId;
  readonly displayName: string;
  readonly title: string;
}

export const EMPLOYEE_PROFILES: Readonly<Record<EmployeeId, EmployeeProfile>> = {
  assistant: { id: "assistant", displayName: "院长助理", title: "研究协调" },
  researcher: { id: "researcher", displayName: "研发员", title: "实现与验证" },
  reviewer: { id: "reviewer", displayName: "审查员", title: "独立复查" }
};

/** Rest spots in front of the sofa; also the initial, idle positions. */
export const REST_TILES: Readonly<Record<EmployeeId, GridPoint>> = {
  assistant: { x: 2, y: 9 },
  researcher: { x: 3, y: 9 },
  reviewer: { x: 4, y: 9 }
};

export const INITIAL_FACING: IsoDirection = "se";
export const REST_FACING: IsoDirection = "ne";

export const EMPLOYEE_INITIAL_TILES: Readonly<Record<EmployeeId, GridPoint>> = REST_TILES;

export interface CatPushable {
  readonly furnitureId: string;
  /** Floor tile adjacent to the decoration from which the cat pushes it. */
  readonly spot: GridPoint;
}

export interface CatLayout {
  /** Initial sleeping place on the sofa (also a valid sleeping goal). */
  readonly initialTile: GridPoint;
  readonly sleepSpots: readonly GridPoint[];
  readonly bowlTile: GridPoint;
  readonly wanderSpots: readonly GridPoint[];
  readonly pushables: readonly CatPushable[];
}

export const CAT_LAYOUT: CatLayout = {
  initialTile: { x: 2, y: 8 },
  sleepSpots: [
    { x: 3, y: 10 },
    { x: 2, y: 8 }
  ],
  bowlTile: { x: 5, y: 9 },
  wanderSpots: [
    { x: 8, y: 3 },
    { x: 7, y: 4 },
    { x: 8, y: 6 },
    { x: 6, y: 8 },
    { x: 11, y: 5 },
    { x: 5, y: 4 },
    { x: 4, y: 7 },
    { x: 7, y: 9 },
    { x: 12, y: 8 },
    { x: 1, y: 2 }
  ],
  pushables: [
    { furnitureId: "decor-mug", spot: { x: 8, y: 5 } },
    { furnitureId: "decor-books", spot: { x: 12, y: 4 } }
  ]
};

/**
 * One read-only bundle of the static world layout (the shared WorldSnapshot
 * itself has no room/workstation fields). Mutable state stays in WorldState
 * and the snapshot; this bundle never changes at runtime.
 */
export interface OfficeLayout {
  readonly room: RoomDescriptor;
  readonly map: OfficeMap;
  readonly workstations: Readonly<Record<EmployeeId, Workstation>>;
  readonly restTiles: Readonly<Record<EmployeeId, GridPoint>>;
  readonly initialTiles: Readonly<Record<EmployeeId, GridPoint>>;
  readonly cat: CatLayout;
}

export const OFFICE_LAYOUT: OfficeLayout = {
  room: OFFICE_ROOM,
  map: OFFICE_MAP,
  workstations: WORKSTATIONS,
  restTiles: REST_TILES,
  initialTiles: EMPLOYEE_INITIAL_TILES,
  cat: CAT_LAYOUT
};
