// 把世界模块给出的家具摆放解析成场景可以画的精灵。
// 纯函数：场景、开发夹具和离线预览共用同一份规则。

import type { FurniturePlacement, OfficeMap } from "../../../shared/world";
import { SEAT_OWNER_BY_FURNITURE_ID } from "../world/layout";
import type { Atlas, SpriteMeta } from "./atlasTypes";
import { floorVariantIndex } from "./floorVariants";

/** 一格地砖的子单位数。 */
export const TILE_UNITS = 32;

/**
 * 工位椅子在画面上朝桌子收拢的距离（格）。
 * 椅子的逻辑格离桌子整整一格，人坐在椅子中心时手够不着桌面上的键盘；
 * 这里只改画面锚点，逻辑坐标和寻路规则不变。
 */
export const CHAIR_PULL = 0.3125;

/** 摆放的画面锚点（格）：工位椅子朝桌子（-y）收拢，其余摆放不变。 */
export function visualAnchor(placement: ResolvedPlacement): { readonly x: number; readonly y: number } {
  const pulled = SEAT_OWNER_BY_FURNITURE_ID[placement.id] !== undefined;
  return {
    x: placement.x / TILE_UNITS,
    y: placement.y / TILE_UNITS - (pulled ? CHAIR_PULL : 0)
  };
}

/** 员工落座时的画面锚点（格）：和收拢后的椅子一致。 */
export function seatAnchor(tile: { readonly x: number; readonly y: number }): {
  readonly x: number;
  readonly y: number;
} {
  return { x: tile.x, y: tile.y - CHAIR_PULL };
}

/** 墙的厚度（子单位）。 */
export const WALL_THICKNESS = 4;

/** 墙高（像素）。 */
export const WALL_HEIGHT = 96;

export type PlacementLayer = "wall" | "decal" | "object";

export interface ResolvedPlacement {
  readonly id: string;
  readonly spriteKey: string;
  readonly shadowKey: string | null;
  /** 家具后半部分（靠背）的精灵键；没有则为空。 */
  readonly backKey: string | null;
  readonly mirror: boolean;
  readonly missing: boolean;
  readonly layer: PlacementLayer;
  /** 锚点的世界坐标（子单位）。 */
  readonly x: number;
  readonly y: number;
  /** 占地范围（含首尾的地砖坐标）。 */
  readonly tileX0: number;
  readonly tileY0: number;
  readonly tileX1: number;
  readonly tileY1: number;
  /** 深度排序键：占地中心的 x + y。 */
  readonly depth: number;
  readonly wall: "left" | "right" | null;
}

/** 墙面物品贴在哪面墙上：优先看位置，其次看旋转。 */
export function wallSideOf(placement: FurniturePlacement): "left" | "right" {
  if (placement.position.x === 0 && placement.position.y !== 0) {
    return "left";
  }
  if (placement.position.y === 0 && placement.position.x !== 0) {
    return "right";
  }
  return placement.rotation === 90 || placement.rotation === 270 ? "right" : "left";
}

export function resolvePlacement(placement: FurniturePlacement, atlas: Atlas): ResolvedPlacement {
  const { width, depth } = placement.footprint;
  const tileX0 = placement.position.x;
  const tileY0 = placement.position.y;
  const tileX1 = tileX0 + Math.max(0, width - 1);
  const tileY1 = tileY0 + Math.max(0, depth - 1);
  const centerX = (tileX0 + tileX1) / 2;
  const centerY = (tileY0 + tileY1) / 2;

  const base = atlas.sprites[placement.assetKey];
  if (!base) {
    return {
      id: placement.id,
      spriteKey: placement.assetKey,
      shadowKey: null,
      backKey: null,
      mirror: false,
      missing: true,
      layer: "object",
      x: centerX * TILE_UNITS,
      y: centerY * TILE_UNITS,
      tileX0,
      tileY0,
      tileX1,
      tileY1,
      depth: centerX + centerY,
      wall: null
    };
  }

  if (base.kind === "wall") {
    const side = wallSideOf(placement);
    const rightKey = placement.assetKey + "-right";
    const hasRight = side === "right" && atlas.sprites[rightKey] !== undefined;
    const spriteKey = hasRight ? rightKey : placement.assetKey;
    return {
      id: placement.id,
      spriteKey,
      shadowKey: null,
      backKey: null,
      mirror: side === "right" && !hasRight,
      missing: false,
      layer: "wall",
      x: side === "left" ? -TILE_UNITS / 2 : centerX * TILE_UNITS,
      y: side === "left" ? centerY * TILE_UNITS : -TILE_UNITS / 2,
      tileX0,
      tileY0,
      tileX1,
      tileY1,
      depth: centerX + centerY,
      wall: side
    };
  }

  const rotated = base.rotations?.[String(placement.rotation)];
  const quarter = placement.rotation === 90 || placement.rotation === 270;
  const spriteKey = rotated ?? placement.assetKey;
  const meta: SpriteMeta = atlas.sprites[spriteKey] ?? base;
  return {
    id: placement.id,
    spriteKey,
    shadowKey: meta.shadow ?? null,
    backKey: meta.back ?? null,
    mirror: rotated === undefined && quarter && base.mirror === true,
    missing: false,
    layer: meta.kind === "decal" || meta.kind === "fx" ? "decal" : "object",
    x: centerX * TILE_UNITS,
    y: centerY * TILE_UNITS,
    tileX0,
    tileY0,
    tileX1,
    tileY1,
    depth: centerX + centerY,
    wall: null
  };
}

export interface FloorTile {
  readonly tileX: number;
  readonly tileY: number;
  readonly spriteKey: string;
  readonly missing: boolean;
}

export function resolveFloor(map: OfficeMap, atlas: Atlas): readonly FloorTile[] {
  const tiles: FloorTile[] = [];
  const hasVariants = atlas.sprites[map.floorAssetKey + "-0"] !== undefined;
  for (let tileY = 0; tileY < map.rows; tileY += 1) {
    for (let tileX = 0; tileX < map.columns; tileX += 1) {
      const spriteKey = hasVariants
        ? map.floorAssetKey + "-" + floorVariantIndex(tileX, tileY)
        : map.floorAssetKey;
      tiles.push({
        tileX,
        tileY,
        spriteKey,
        missing: atlas.sprites[spriteKey] === undefined
      });
    }
  }
  return tiles;
}
