// 房间在场景像素里的范围。纯函数，不依赖渲染库，相机、场景和测试共用。

import type { OfficeMap } from "../../../shared/world";
import { WALL_HEIGHT } from "./placement";

export interface RoomBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** 墙端收口精灵在墙面两端各多画出来的宽度（像素）。 */
export const WALL_END_OVERHANG = 32;
/** 墙面精灵顶部比墙高多出来的高度（像素）：地砖菱形的上半部分。 */
export const WALL_TOP_OVERHANG = 32;
/** 房间四周的留白（像素），避免贴边裁切。 */
export const ROOM_PADDING = 12;

/** 房间在场景像素里的范围（含墙端收口和四周留白）。 */
export function roomBounds(map: OfficeMap): RoomBounds {
  return {
    left: -map.rows * 32 - WALL_END_OVERHANG - ROOM_PADDING,
    top: -WALL_HEIGHT - WALL_TOP_OVERHANG - ROOM_PADDING,
    right: map.columns * 32 + WALL_END_OVERHANG + ROOM_PADDING,
    bottom: (map.columns + map.rows) * 16 - 16 + ROOM_PADDING
  };
}
