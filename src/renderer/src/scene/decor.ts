// 场景层的纯视觉装饰。
//
// 世界地图（snapshot.map）决定逻辑上的家具与占位；这里补充的是不参与寻路的挂件和
// 角落摆件：墙面上的东西不占地面，地面上的只放在角色路线不会经过的角落。
// 预设按地图 id 匹配；地图里已经出现同名 assetKey 时自动跳过，方便以后把它们
// 正式收进世界地图。

import type { FurnitureKind, FurniturePlacement, OfficeMap } from "../../../shared/world";

function item(
  id: string,
  kind: FurnitureKind,
  assetKey: string,
  x: number,
  y: number,
  width = 1,
  depth = 1
): FurniturePlacement {
  return { id, kind, assetKey, position: { x, y }, footprint: { width, depth }, rotation: 0 };
}

/** 主办公室的装饰预设：位置按 16×12 的世界地图排布，墙面物品的 footprint 用来确定沿墙中心。 */
const MAIN_OFFICE: readonly FurniturePlacement[] = [
  // 右墙：门与右窗之间的白板，角落里的乌贼海报。
  // 白板占 3 格，中心在 8.75 格：右边缘让开右窗的窗台，左边缘不碰门。
  item("decor-whiteboard", "decoration", "whiteboard", 7.75, 0, 3, 1),
  item("decor-poster", "decoration", "decoration-squid-poster", 14, 0),
  // 左墙：沙发旁的第二扇窗
  item("decor-window", "window", "window-b", 0, 8, 1, 3),
  // 右后角：咖啡吧和饮水机
  item("decor-coffee", "decoration", "coffee-bar", 14, 0),
  item("decor-water", "decoration", "water-cooler", 15, 0),
  // 左墙窗下：乌贼坐墩
  item("decor-pouf", "decoration", "decoration-squid-pouf", 0, 10),
  // 前角：会议桌和两只圆凳
  item("decor-meeting", "decoration", "table-meeting", 14, 10),
  item("decor-stool-a", "chair", "stool-round", 13, 10),
  item("decor-stool-b", "chair", "stool-round", 14, 9)
];

const PRESETS: Readonly<Record<string, readonly FurniturePlacement[]>> = {
  "squid-office-main": MAIN_OFFICE
};

/** 某个地图对应的装饰；地图尺寸对不上或没有预设时返回空列表。 */
export function decorFor(map: OfficeMap): readonly FurniturePlacement[] {
  const preset = PRESETS[map.id];
  if (!preset || map.columns !== 16 || map.rows !== 12) {
    return [];
  }
  const existing = new Set(map.furniture.map((f) => f.assetKey));
  return preset.filter((f) => !existing.has(f.assetKey));
}
