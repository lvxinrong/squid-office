import {
  ISO_ELEVATION,
  ISO_TILE_HEIGHT,
  ISO_TILE_WIDTH
} from "../../../../shared/world";
import type { GridPoint } from "../../../../shared/world";
import {
  compareOcclusion,
  directionBetweenTiles,
  gridToScreen,
  occlusionDepth,
  screenToGrid,
  screenToGridContinuous,
  sortByOcclusion,
  tileToIso
} from "../coordinates";
import { assert, deepEqual, equal, test } from "./harness";

const ORIGIN = { x: 0, y: 0 };

function assertClose(actual: number, expected: number, message: string): void {
  assert(Math.abs(actual - expected) < 1e-9, `${message}: 期望 ${expected}，实际 ${actual}`);
}

test("坐标：使用公共 ISO_* 常量进行等距投影（含 z 与自定义原点）", () => {
  equal(ISO_TILE_WIDTH, 64);
  equal(ISO_TILE_HEIGHT, 32);
  equal(ISO_ELEVATION, 32);

  deepEqual(gridToScreen({ x: 0, y: 0 }), { x: 0, y: 0 });
  deepEqual(gridToScreen({ x: 1, y: 0 }), { x: 32, y: 16 });
  deepEqual(gridToScreen({ x: 0, y: 1 }), { x: -32, y: 16 });
  deepEqual(gridToScreen({ x: 1, y: 1 }), { x: 0, y: 32 });
  deepEqual(gridToScreen({ x: 2, y: 3 }), { x: -32, y: 80 });
  // z is in elevation units; one unit removes ISO_ELEVATION pixels from y.
  deepEqual(gridToScreen({ x: 2, y: 1, z: 2 }), { x: 32, y: 48 - 64 });

  const origin = { x: 100, y: -40 };
  deepEqual(gridToScreen({ x: 0, y: 0 }, origin), origin);
  deepEqual(gridToScreen({ x: 1, y: 1 }, origin), { x: 100, y: -8 });
  deepEqual(gridToScreen({ x: 2, y: 3 }, ORIGIN), { x: -32, y: 80 });
});

test("坐标：地图范围内所有格点正向→逆向投影可逆（多个原点）", () => {
  const origins = [ORIGIN, { x: 120, y: -35 }, { x: 500, y: 333 }];
  for (const origin of origins) {
    for (let x = 0; x < 16; x += 1) {
      for (let y = 0; y < 12; y += 1) {
        const tile: GridPoint = { x, y };
        const projected = gridToScreen(tile, origin);
        deepEqual(screenToGrid(projected, origin), tile, `格点 (${x},${y}) 逆向失败`);
        const continuous = screenToGridContinuous(projected, origin);
        assertClose(continuous.x, x, "continuous.x");
        assertClose(continuous.y, y, "continuous.y");
      }
    }
  }

  // The conversion itself has no map-bound restriction.
  for (const tile of [
    { x: -3, y: 4 },
    { x: 20, y: -7 },
    { x: 104, y: 55 }
  ]) {
    deepEqual(screenToGrid(gridToScreen(tile), ORIGIN), tile);
  }
});

test("坐标：screenToGrid 取最近格，screenToGridContinuous 保留小数", () => {
  const centre = gridToScreen({ x: 2, y: 3 });
  const slightlyRight = { x: centre.x + 10, y: centre.y };
  const continuous = screenToGridContinuous(slightlyRight);
  assertClose(continuous.x, 2 + 10 / 64, "连续 x");
  assertClose(continuous.y, 3 - 10 / 64, "连续 y");
  deepEqual(screenToGrid(slightlyRight), { x: 2, y: 3 });

  // One pixel left of the centre still belongs to the same rounded tile.
  deepEqual(screenToGrid({ x: centre.x - 10, y: centre.y }), { x: 2, y: 3 });
  // A point just across the real midpoint rounds into the next tile.
  const next: GridPoint = { x: 3, y: 3 };
  deepEqual(screenToGrid(gridToScreen(next)), next);
});

test("坐标：tileToIso 与四向朝向", () => {
  deepEqual(tileToIso({ x: 2, y: 3 }), { x: 2, y: 3, z: 0 });
  equal(directionBetweenTiles({ x: 1, y: 1 }, { x: 2, y: 1 }), "se");
  equal(directionBetweenTiles({ x: 1, y: 1 }, { x: 1, y: 2 }), "sw");
  equal(directionBetweenTiles({ x: 1, y: 1 }, { x: 0, y: 1 }), "nw");
  equal(directionBetweenTiles({ x: 1, y: 1 }, { x: 1, y: 0 }), "ne");
  equal(directionBetweenTiles({ x: 1, y: 1 }, { x: 1, y: 1 }), null);
});

test("遮挡：先按 x+y，再按 z，再按稳定实体 ID，不依赖输入顺序", () => {
  const entries = [
    { id: "b", x: 2, y: 1, z: 1 }, // depth 3, z 1
    { id: "a", x: 2, y: 1, z: 1 }, // depth 3, z 1, id before b
    { id: "c", x: 2, y: 1, z: 0 }, // depth 3, z 0
    { id: "z", x: 4, y: 0 }, // depth 4 (z omitted = 0)
    { id: "early", x: 0, y: 0 } // depth 0
  ];
  const sorted = sortByOcclusion(entries).map((entry) => entry.id);
  deepEqual(sorted, ["early", "c", "a", "b", "z"]);
  deepEqual(
    entries.map((entry) => entry.id),
    ["b", "a", "c", "z", "early"],
    "sortByOcclusion 不能修改输入数组"
  );
  equal(occlusionDepth({ x: 2, y: 3 }), 5);
  assert(compareOcclusion(entries[0]!, entries[1]!) > 0, "同深度同 z 应按 ID 排序");
  equal(compareOcclusion(entries[0]!, { ...entries[0]! }), 0);
  deepEqual(
    sortByOcclusion([...entries].reverse()).map((entry) => entry.id),
    sorted,
    "反向输入应得到同一遮挡顺序"
  );
});
