// 键盘与猫趴键盘共用的几何。
//
// 桌子的局部坐标以占地中心为原点，单位是子单位（1 格 = 32 子单位），+y 是朝向使用者的正面。
// 美术生成器（tools/art/furniture.ts）按这里的常量画桌面、键盘和显示器，
// 运行时（actors.ts）按同一份常量算猫趴键盘的落点，测试据此核对遮挡关系，
// 所以画面上不会出现散落的魔法偏移量。

import type { FurniturePlacement } from "../../../shared/world";
import { TILE_UNITS } from "./placement";

/** 桌面：桌板从 z0 到 z1，桌面高度是 DESK_SURFACE_Z。 */
export const DESK_TOP = { x0: -31, y0: -13, x1: 31, y1: 13, z0: 17, z1: 20 } as const;

/** 桌面高度（像素）。 */
export const DESK_SURFACE_Z = DESK_TOP.z1;

/** 键盘：长边沿 x，厚度 2 像素。 */
export const KEYBOARD_BOX = { x0: 8, y0: 6, x1: 26, y1: 12, thickness: 2 } as const;

/** 键盘顶面高度（像素）。 */
export const KEYBOARD_TOP_Z = DESK_SURFACE_Z + KEYBOARD_BOX.thickness;

/** 主显示器：屏幕朝 +y。 */
export const MONITOR_PANEL = { x0: 5, x1: 27, y0: -11, y1: -9, z0: 24, z1: 42 } as const;
/** 主显示器的底座。 */
export const MONITOR_BASE = { x0: 12, x1: 20, y0: -12, y1: -8, z0: 20, z1: 21 } as const;
/** 主显示器的支架。 */
export const MONITOR_NECK = { x0: 15, x1: 17, y0: -11, y1: -9, z0: 21, z1: 25 } as const;
/** 研发员工位左侧的竖屏。 */
export const MONITOR_SIDE = { x0: -9, x1: 1, y0: -11, y1: -9, z0: 22, z1: 40 } as const;
/** 竖屏的底座。 */
export const MONITOR_SIDE_BASE = { x0: -6, x1: 0, y0: -12, y1: -9, z0: 20, z1: 21 } as const;

/**
 * 猫在家具上时，深度比这件家具靠前多少（格）：
 * 猫画在桌子之后（挡住桌面），又画在坐在桌前的员工之后（不挡手）。
 */
export const CAT_ON_FURNITURE_DEPTH = 0.25;

/**
 * 猫趴键盘时身体的落点：键盘矩形里的归一化位置（u 沿长边，v 沿短边）。
 * 取右端中点：猫身盖住键盘靠右的一半，双手和显示器都露在外面。
 */
export const CAT_ON_KEYBOARD_UV = { u: 1, v: 0.5 } as const;

export interface DeskPoint {
  readonly x: number;
  readonly y: number;
}

/** 键盘矩形里的归一化位置 → 桌子局部坐标（子单位）。 */
export function keyboardLocalPoint(
  u: number = CAT_ON_KEYBOARD_UV.u,
  v: number = CAT_ON_KEYBOARD_UV.v
): DeskPoint {
  return {
    x: KEYBOARD_BOX.x0 + (KEYBOARD_BOX.x1 - KEYBOARD_BOX.x0) * u,
    y: KEYBOARD_BOX.y0 + (KEYBOARD_BOX.y1 - KEYBOARD_BOX.y0) * v
  };
}

/** 桌子的画面锚点（格）：position + (footprint - 1) / 2。 */
export function deskAnchor(placement: FurniturePlacement): DeskPoint {
  return {
    x: placement.position.x + (placement.footprint.width - 1) / 2,
    y: placement.position.y + (placement.footprint.depth - 1) / 2
  };
}

/**
 * 桌子局部坐标（子单位）→ 世界网格坐标（格）。
 * 只支持未旋转的桌子：旋转后的桌子是另一张精灵，局部坐标的朝向要另行推导。
 */
export function deskLocalToGrid(placement: FurniturePlacement, local: DeskPoint): DeskPoint | null {
  if (placement.rotation !== 0) {
    return null;
  }
  const anchor = deskAnchor(placement);
  return { x: anchor.x + local.x / TILE_UNITS, y: anchor.y + local.y / TILE_UNITS };
}

/** 桌子局部坐标在高度 zPx 处、相对桌子锚点的屏幕偏移（像素）。 */
export function deskLocalToScreen(local: DeskPoint, zPx: number): DeskPoint {
  return { x: local.x - local.y, y: (local.x + local.y) / 2 - zPx };
}

/** 猫趴键盘时的画面锚点：网格坐标（格）与抬升高度（像素）；桌子旋转过时返回 null。 */
export function catKeyboardAnchor(
  placement: FurniturePlacement
): { readonly x: number; readonly y: number; readonly zPx: number } | null {
  const grid = deskLocalToGrid(placement, keyboardLocalPoint());
  return grid === null ? null : { x: grid.x, y: grid.y, zPx: KEYBOARD_TOP_Z };
}
