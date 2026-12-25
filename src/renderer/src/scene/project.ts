// 世界网格坐标到场景像素的投影。
// 场景像素就是美术像素：1 格地砖宽 64 像素；高度直接用像素表示。

import { ISO_ELEVATION } from "../../../shared/world";
import { gridToScreen } from "../world/coordinates";

export interface ScenePoint {
  readonly x: number;
  readonly y: number;
}

/** 网格坐标（格，可为小数）在高度 zPx 像素处的场景坐标。 */
export function project(x: number, y: number, zPx = 0): ScenePoint {
  const point = gridToScreen({ x, y, z: zPx / ISO_ELEVATION });
  return { x: Math.round(point.x), y: Math.round(point.y) };
}
