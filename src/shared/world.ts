export const EMPLOYEE_IDS = ["assistant", "researcher", "reviewer"] as const;

export type EmployeeId = (typeof EMPLOYEE_IDS)[number];

export const ISO_TILE_WIDTH = 64;
export const ISO_TILE_HEIGHT = 32;
export const ISO_ELEVATION = 32;

export interface GridPoint {
  readonly x: number;
  readonly y: number;
}

export interface IsoPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export type IsoDirection = "ne" | "nw" | "se" | "sw";

export type SessionState =
  | "idle"
  | "working"
  | "waiting-confirmation"
  | "finished"
  | "unknown";

export type EmployeeActivity =
  | "idle"
  | "walking"
  | "working"
  | "waiting"
  | "resting"
  | "unknown";

export type CatState =
  | "sleeping"
  | "wandering"
  | "eating"
  | "watching-agents"
  | "sitting-on-keyboard"
  | "knocking-things-over"
  | "ignoring-everyone";

export type FurnitureKind =
  | "desk"
  | "chair"
  | "sofa"
  | "bookshelf"
  | "plant"
  | "rug"
  | "window"
  | "door"
  | "lamp"
  | "cat-bed"
  | "cat-bowl"
  | "decoration";

export type FurnitureRotation = 0 | 90 | 180 | 270;

export interface FurniturePlacement {
  readonly id: string;
  readonly kind: FurnitureKind;
  readonly assetKey: string;
  readonly position: GridPoint;
  readonly footprint: {
    readonly width: number;
    readonly depth: number;
  };
  readonly rotation: FurnitureRotation;
}

export interface OfficeMap {
  readonly id: string;
  readonly columns: number;
  readonly rows: number;
  readonly floorAssetKey: string;
  readonly furniture: readonly FurniturePlacement[];
}

export interface EmployeeSnapshot {
  readonly id: EmployeeId;
  readonly displayName: string;
  readonly title: string;
  readonly sessionId: string | null;
  readonly turnId: string | null;
  readonly sessionState: SessionState;
  readonly activity: EmployeeActivity;
  readonly position: IsoPoint;
  readonly tile: GridPoint;
  readonly target: GridPoint | null;
  readonly facing: IsoDirection;
  readonly lastActivityAt: number | null;
}

export interface CatSnapshot {
  readonly state: CatState;
  readonly position: IsoPoint;
  readonly tile: GridPoint;
  readonly target: GridPoint | null;
  readonly facing: IsoDirection;
}

export interface WorldSnapshot {
  readonly revision: number;
  readonly updatedAt: number;
  readonly map: OfficeMap;
  readonly employees: Readonly<Record<EmployeeId, EmployeeSnapshot>>;
  readonly cat: CatSnapshot;
}
