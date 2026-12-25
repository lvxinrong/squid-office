/**
 * 墙面装饰布局验证：同一面墙上的挂件（窗、门、白板、海报、挂钟）不能互相压住。
 * 直接用运行时同一套投影与锚点规则，把每个挂件的非透明像素落到场景坐标里比对。
 */

import { decorFor } from "../../decor";
import { resolvePlacement } from "../../placement";
import { project } from "../../project";
import { OFFICE_MAP } from "../../../world/layout";
import { SHEETS, SPRITES } from "../art/index";
import { buildAssets } from "../build";
import { IsoCanvas } from "../iso";
import { assert, test } from "./harness";

test("墙面装饰：同一面墙上的挂件互不重叠", () => {
  const { atlas, sprites } = buildAssets(SPRITES, SHEETS);
  const placements = [...OFFICE_MAP.furniture, ...decorFor(OFFICE_MAP)].map((placement) =>
    resolvePlacement(placement, atlas)
  );
  const covered = new Map<string, string>();
  const overlaps = new Map<string, number>();
  for (const placement of placements) {
    if (placement.layer !== "wall" || placement.wall === null) {
      continue;
    }
    const sprite = sprites.get(placement.spriteKey);
    assert(sprite !== undefined, "缺少墙面精灵 " + placement.spriteKey);
    const canvas = sprite.canvas as IsoCanvas;
    const anchor = project(placement.x / 32, placement.y / 32);
    for (let py = 0; py < canvas.height; py += 1) {
      for (let px = 0; px < canvas.width; px += 1) {
        if (canvas.get(px, py) === 0) {
          continue;
        }
        const dx = placement.mirror ? canvas.ox - px : px - canvas.ox;
        const key = placement.wall + "|" + (anchor.x + dx) + "|" + (anchor.y + py - canvas.oy);
        const other = covered.get(key);
        if (other !== undefined && other !== placement.id) {
          const pair = other + " × " + placement.id;
          overlaps.set(pair, (overlaps.get(pair) ?? 0) + 1);
        } else {
          covered.set(key, placement.id);
        }
      }
    }
  }
  const report = [...overlaps.entries()].map(([pair, count]) => pair + " 重叠 " + count + " 像素");
  assert(report.length === 0, "墙面挂件重叠：" + report.join("；"));
});
