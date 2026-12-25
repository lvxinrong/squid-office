/**
 * 相机回归测试：窗口在临界宽度附近变化时，办公室必须完整可见，
 * 缩放不能出现大幅跳变。
 */

import { fitCamera, type Camera } from "../camera";
import { roomBounds, type RoomBounds } from "../bounds";
import type { OfficeMap } from "../../../../shared/world";
import { assert, equal, test } from "../tools/__tests__/harness";

const MAP: OfficeMap = {
  id: "test-office",
  columns: 16,
  rows: 12,
  floorAssetKey: "floor-wood",
  furniture: []
};

const BOUNDS: RoomBounds = roomBounds(MAP);

function contentBox(camera: Camera, bounds: RoomBounds = BOUNDS) {
  return {
    left: camera.x + bounds.left * camera.scale,
    top: camera.y + bounds.top * camera.scale,
    right: camera.x + bounds.right * camera.scale,
    bottom: camera.y + bounds.bottom * camera.scale
  };
}

function assertFullyVisible(
  camera: Camera,
  width: number,
  height: number,
  label: string
): void {
  const box = contentBox(camera);
  const tolerance = 1e-6;
  assert(
    box.left >= -tolerance &&
      box.top >= -tolerance &&
      box.right <= width + tolerance &&
      box.bottom <= height + tolerance,
    label +
      "：内容越界 " +
      JSON.stringify({ box, width, height, scale: camera.scale })
  );
}

test("16×12 地图的房间包围盒是 984×584", () => {
  equal(BOUNDS.right - BOUNDS.left, 984, "宽度");
  equal(BOUNDS.bottom - BOUNDS.top, 584, "高度");
});

test("审查员测过的 846/847/850/880 宽度都完整可见且缩放连续", () => {
  const widths = [840, 846, 847, 850, 880, 900];
  let previous = 0;
  for (const width of widths) {
    const camera = fitCamera({ width, height: 900 }, BOUNDS, 1);
    assertFullyVisible(camera, width, 900, "宽度 " + width);
    if (previous > 0) {
      const jump = camera.scale / previous;
      assert(jump > 0.99 && jump < 1.05, "宽度 " + width + " 处出现跳变：" + jump.toFixed(4));
    }
    previous = camera.scale;
  }
  // 846 与 847 的缩放几乎一致：临界宽度不再触发裁切。
  const a = fitCamera({ width: 846, height: 900 }, BOUNDS, 1);
  const b = fitCamera({ width: 847, height: 900 }, BOUNDS, 1);
  assert(Math.abs(a.scale - b.scale) < 0.01, "846 与 847 的缩放差过大");
});

test("各种窗口尺寸和设备像素比下内容都完整可见", () => {
  const widths = [320, 520, 684, 880, 984, 1040, 1376, 1920];
  const heights = [300, 480, 584, 700, 860, 1080];
  const ratios = [1, 1.25, 1.5, 2, 3];
  for (const width of widths) {
    for (const height of heights) {
      for (const ratio of ratios) {
        const camera = fitCamera({ width, height }, BOUNDS, ratio);
        assertFullyVisible(camera, width, height, width + "×" + height + "@" + ratio);
        assert(camera.scale > 0, "缩放必须为正");
      }
    }
  }
});

test("缩放随视口单调不减，没有回落", () => {
  for (const ratio of [1, 2]) {
    let previous = 0;
    for (let width = 300; width <= 2000; width += 1) {
      const camera = fitCamera({ width, height: 1200 }, BOUNDS, ratio);
      assert(camera.scale >= previous - 1e-9, "宽度 " + width + " 处缩放回落");
      previous = camera.scale;
    }
  }
});

test("相邻宽度之间的缩放变化不超过 7%", () => {
  for (const ratio of [1, 1.5, 2]) {
    let previous = fitCamera({ width: 300, height: 1200 }, BOUNDS, ratio).scale;
    for (let width = 301; width <= 2000; width += 1) {
      const camera = fitCamera({ width, height: 1200 }, BOUNDS, ratio);
      const jump = camera.scale / previous;
      assert(jump < 1.07, "设备像素比 " + ratio + "、宽度 " + width + " 处跳变 " + jump.toFixed(4));
      previous = camera.scale;
    }
  }
});

test("理想倍数接近整数倍时取整数倍，像素完全均匀", () => {
  // 舞台正好等于房间尺寸：理想倍数 2，取 2。
  const exact = fitCamera({ width: 984, height: 584 }, BOUNDS, 2);
  equal(exact.scale, 1, "整数倍时每个美术像素占 1 个 CSS 像素");
  equal(exact.crisp, true, "整数倍时用最近邻采样");
  // 1440×900 面板收起时的舞台：理想倍数 2.8，离 2 只差 28%，不硬切。
  const wide = fitCamera({ width: 1376, height: 860 }, BOUNDS, 2);
  assert(wide.scale > 1.3 && wide.scale < 1.45, "宽窗口应连续缩放：" + wide.scale);
  equal(wide.crisp, true, "放大时用最近邻采样");
  // 820×600 面板展开时的舞台：理想倍数 1.06，取 1。
  const small = fitCamera({ width: 520, height: 560 }, BOUNDS, 2);
  equal(small.scale, 0.5, "小窗口取整数倍 1");
});

test("位置对齐设备像素网格", () => {
  for (const ratio of [1, 1.5, 2]) {
    for (const [width, height] of [
      [984, 584],
      [1376, 860],
      [520, 560],
      [700, 400]
    ] as const) {
      const camera = fitCamera({ width, height }, BOUNDS, ratio);
      const deviceX = camera.x * ratio;
      const deviceY = camera.y * ratio;
      assert(
        Math.abs(deviceX - Math.round(deviceX)) < 1e-6 &&
          Math.abs(deviceY - Math.round(deviceY)) < 1e-6,
        width + "×" + height + "@" + ratio + " 的位置没有对齐设备像素"
      );
    }
  }
});

test("视口为零或负数时不崩溃", () => {
  const camera = fitCamera({ width: 0, height: 0 }, BOUNDS, 2);
  assert(Number.isFinite(camera.scale) && Number.isFinite(camera.x) && Number.isFinite(camera.y), "出现非有限值");
});

test("缩到 1 个设备像素以下时改用线性过滤", () => {
  const tiny = fitCamera({ width: 400, height: 300 }, BOUNDS, 1);
  equal(tiny.crisp, false, "过小时不用最近邻");
  assertFullyVisible(tiny, 400, 300, "400×300");
});
