// 资源定义与画布工厂。
//
// 所有精灵的锚点统一为 (0.5, 1)：
//   家具   锚点 = 占地中心在地面的接触点
//   墙面   锚点 = 墙面与地面交线上、该资源沿墙跨度中点
//   角色   锚点 = 脚底
// 为了让锚点落在图片底边，家具图片在占地前半部分之下留有透明行。

import { IsoCanvas, type Rotation, type WallSide } from "./iso";

export type AssetKind =
  | "floor"
  | "floor-edge"
  | "wall-tile"
  | "wall"
  | "furniture"
  | "decal"
  | "fx"
  | "icon"
  | "portrait";

/** 投影用的长方体：局部坐标（子单位）与高度（像素）。 */
export interface ShadowBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly h: number;
}

export interface SpriteDef {
  readonly key: string;
  readonly kind: AssetKind;
  /** 占地（格）：旋转 0 时的宽与深。 */
  readonly footprint?: readonly [number, number];
  /** 内容高度（像素）。 */
  readonly height?: number;
  /** 沿墙跨度（子单位），仅墙面资源使用。 */
  readonly span?: number;
  readonly wallSide?: WallSide;
  /** 需要生成的旋转变体，默认只有 0。 */
  readonly rotations?: readonly Rotation[];
  /** 缺少旋转变体时是否允许镜像。 */
  readonly mirror?: boolean;
  /** 投影长方体；false 表示不生成投影；省略时按占地与高度生成。 */
  readonly shadow?: readonly ShadowBox[] | false;
  /** 图标类资源的固定尺寸。 */
  readonly size?: readonly [number, number];
  /** 可以落座或放置东西的表面高度（像素）。 */
  readonly surface?: number;
  /** 家具后半部分（靠背）的精灵键：有人坐在上面时要画在角色之后。 */
  readonly back?: string;
  /** 自定义画布（墙面投影、地面边缘等不按占地计算的精灵）。 */
  readonly canvas?: (rotation: Rotation) => IsoCanvas;
  /** 半透明纯色贴花：画布里的 1 表示实心，2 表示棋盘格抖动边缘。 */
  readonly tint?: { readonly rgb: readonly [number, number, number]; readonly alpha: number };
  readonly draw: (c: IsoCanvas) => void;
  readonly post?: (c: IsoCanvas) => void;
}

export interface SheetFrame {
  readonly name: string;
  readonly ms: number;
  readonly draw: (c: IsoCanvas) => void;
}

export interface SheetDef {
  readonly key: string;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly frames: readonly SheetFrame[];
}

export function ceil16(value: number): number {
  return Math.ceil(value / 16) * 16;
}

/** 家具与地面贴花：占地 w×d 格，内容高度 h 像素。 */
export function furnitureCanvas(w: number, d: number, h: number, rotation: Rotation): IsoCanvas {
  const half = (w + d) * 16;
  const width = half * 2 + 16;
  const height = ceil16(half * 2 + h + 8);
  return new IsoCanvas(width, height, half + 8, height - half, rotation);
}

/**
 * 墙面资源：沿墙跨度 span 子单位，最高 zmax 像素。
 * 画布原点是墙脚中心（墙面与地面交线上、跨度中点）；墙脚沿斜边延伸，
 * 跨度两端分别比原点高、低 span / 4 像素。
 */
export function wallCanvas(_side: WallSide, span: number, zmax: number): IsoCanvas {
  const width = span + 32;
  const height = ceil16(span / 2 + zmax + 12);
  return new IsoCanvas(width, height, width / 2, height - 8, 0);
}

/** 投影画布：在家具画布的基础上向右下留出投影长度。 */
export function shadowCanvas(w: number, d: number, reach: number, rotation: Rotation): IsoCanvas {
  const half = (w + d) * 16;
  const width = 2 * (half + reach + 8);
  const pad = half + Math.ceil(reach / 2) + 2;
  const height = ceil16(pad + half + 8);
  return new IsoCanvas(width, height, width / 2, height - pad, rotation);
}

export function spriteCanvas(def: SpriteDef, rotation: Rotation): IsoCanvas {
  if (def.canvas) {
    return def.canvas(rotation);
  }
  if (def.size) {
    return new IsoCanvas(def.size[0], def.size[1], Math.floor(def.size[0] / 2), def.size[1], 0);
  }
  switch (def.kind) {
    case "floor":
      return new IsoCanvas(64, 32, 32, 16, 0);
    case "wall-tile":
    case "wall":
      return wallCanvas(def.wallSide ?? "left", def.span ?? 32, def.height ?? 96);
    default:
      return furnitureCanvas(
        def.footprint?.[0] ?? 1,
        def.footprint?.[1] ?? 1,
        def.height ?? 0,
        rotation
      );
  }
}

export function rotatedKey(key: string, rotation: Rotation): string {
  return rotation === 0 ? key : key + "-r" + rotation;
}
