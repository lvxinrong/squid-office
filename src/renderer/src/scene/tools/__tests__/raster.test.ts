/**
 * 等距光栅化回归验证。
 *
 * 参照光栅器只依赖 iso.ts 文件头写明的投影公式：
 *   screenX = ox + (x - y)，screenY = oy + (x + y) / 2 - z
 * 它对整张画布的每个像素中心做反投影，判断该像素属于长方体的哪个可见面，
 * 再与 IsoCanvas.box() / plane() 的真实输出逐像素比对。
 * 遍历范围故意取整张画布，所以"包围盒漏掉一整条斜边"这类错误一定会被抓住。
 *
 * 约定：每个子单位格（1 子单位 × 1 像素高）用半开区间 [min, max) 归属到唯一像素，
 * 因此相邻面之间既不重叠也不留缝。
 */

import { IsoCanvas, mat, type BoxSpec, type LocalFace, type Rotation } from "../iso";
import { assert, equal, test } from "./harness";

const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

/** 画布足够大，任何用例都不会被裁掉。 */
const CANVAS = 360;
const OX = 180;
const OY = 220;

const FACE_COLOR: Readonly<Record<LocalFace, number>> = {
  top: 1,
  px: 2,
  nx: 3,
  py: 4,
  ny: 5
};

type WorldFace = "top" | "wx" | "wy";

/** 由 toWorld 的定义推出：每个旋转下，世界 +x 面与 +y 面分别是哪个局部面。 */
const LOCAL_OF: Readonly<Record<Rotation, Readonly<Record<WorldFace, LocalFace>>>> = {
  0: { top: "top", wx: "px", wy: "py" },
  90: { top: "top", wx: "py", wy: "nx" },
  180: { top: "top", wx: "nx", wy: "ny" },
  270: { top: "top", wx: "ny", wy: "px" }
};

interface Hit {
  readonly world: WorldFace;
  readonly local: LocalFace;
  readonly u: number;
  readonly v: number;
}

interface WorldBox {
  readonly X0: number;
  readonly X1: number;
  readonly Y0: number;
  readonly Y1: number;
  readonly z0: number;
  readonly z1: number;
}

interface Case {
  readonly name: string;
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly x1: number;
  readonly y1: number;
  readonly z1: number;
}

const CASES: readonly Case[] = [
  { name: "书架（审查员复现参数）", x0: -16, y0: -46, z0: 0, x1: -2, y1: 46, z1: 64 },
  { name: "办公桌面", x0: -31, y0: -13, z0: 21, x1: 31, y1: 13, z1: 24 },
  { name: "细高立柱", x0: -2, y0: -2, z0: 0, x1: 2, y1: 2, z1: 60 },
  { name: "宽扁层板", x0: -40, y0: -4, z0: 10, x1: 40, y1: 4, z1: 12 },
  { name: "单子单位立方体", x0: -1, y0: -1, z0: 0, x1: 1, y1: 1, z1: 1 },
  { name: "偏心高柜", x0: -16, y0: -46, z0: 5, x1: -2, y1: 46, z1: 70 },
  { name: "负坐标薄片", x0: -7, y0: -9, z0: 0, x1: -3, y1: -1, z1: 3 }
];

function worldBoxOf(canvas: IsoCanvas, spec: BoxSpec): WorldBox {
  const [ax, ay] = canvas.toWorld(spec.x0, spec.y0);
  const [bx, by] = canvas.toWorld(spec.x1, spec.y1);
  return {
    X0: Math.min(ax, bx),
    X1: Math.max(ax, bx),
    Y0: Math.min(ay, by),
    Y1: Math.max(ay, by),
    z0: spec.z0,
    z1: spec.z1
  };
}

/** 局部面 px/nx 沿局部 y 展开（原点 y0），py/ny 沿局部 x 展开（原点 x0）。 */
function alongOf(local: LocalFace, lx: number, ly: number, spec: BoxSpec): number {
  return local === "px" || local === "nx" ? Math.floor(ly) - spec.y0 : Math.floor(lx) - spec.x0;
}

/** 像素中心 (px + 0.5, py + 0.5) 落在哪些可见面上。全程整数运算，没有舍入误差。 */
function hitsAt(canvas: IsoCanvas, box: WorldBox, spec: BoxSpec, px: number, py: number): Hit[] {
  const { X0, X1, Y0, Y1, z0, z1 } = box;
  const dx2 = 2 * (px - canvas.ox) + 1;
  const dy2 = 2 * (py - canvas.oy) + 1;
  const hits: Hit[] = [];

  // 顶面 z = z1：x - y = a，(x + y) / 2 = b + z，所以 4x = 2·dy2 + 4z + dx2。
  {
    const x4 = 2 * dy2 + 4 * z1 + dx2;
    const y4 = 2 * dy2 + 4 * z1 - dx2;
    if (x4 >= 4 * X0 && x4 < 4 * X1 && y4 >= 4 * Y0 && y4 < 4 * Y1) {
      const [lx, ly] = canvas.toLocal(x4 / 4, y4 / 4);
      hits.push({
        world: "top",
        local: "top",
        u: Math.floor(lx) - spec.x0,
        v: Math.floor(ly) - spec.y0
      });
    }
  }

  // 朝 +y 的面 Y = Y1
  {
    const x2 = dx2 + 2 * Y1;
    const z4 = x2 + 2 * Y1 - 2 * dy2;
    if (x2 >= 2 * X0 && x2 < 2 * X1 && z4 >= 4 * z0 && z4 < 4 * z1) {
      const [lx, ly] = canvas.toLocal(x2 / 2, Y1);
      const local = LOCAL_OF[canvas.rotation].wy;
      hits.push({
        world: "wy",
        local,
        u: alongOf(local, lx, ly, spec),
        v: Math.floor(z4 / 4) - z0
      });
    }
  }

  // 朝 +x 的面 X = X1
  {
    const y2 = 2 * X1 - dx2;
    const z4 = 2 * X1 + y2 - 2 * dy2;
    if (y2 >= 2 * Y0 && y2 < 2 * Y1 && z4 >= 4 * z0 && z4 < 4 * z1) {
      const [lx, ly] = canvas.toLocal(X1, y2 / 2);
      const local = LOCAL_OF[canvas.rotation].wx;
      hits.push({
        world: "wx",
        local,
        u: alongOf(local, lx, ly, spec),
        v: Math.floor(z4 / 4) - z0
      });
    }
  }

  return hits;
}

interface BoxReport {
  readonly pixels: number;
  readonly counts: Readonly<Record<WorldFace, number>>;
}

function checkBox(item: Case, rotation: Rotation): BoxReport {
  const canvas = new IsoCanvas(CANVAS, CANVAS, OX, OY, rotation);
  const painted = new Set<string>();
  const spec: BoxSpec = {
    x0: item.x0,
    y0: item.y0,
    z0: item.z0,
    x1: item.x1,
    y1: item.y1,
    z1: item.z1,
    mat: mat("walnut", 2),
    paint: (face, u, v) => {
      painted.add(`${face}|${u}|${v}`);
      return FACE_COLOR[face];
    }
  };
  canvas.box(spec);

  const box = worldBoxOf(canvas, spec);
  const expected = new Set<string>();
  const counts: Record<WorldFace, number> = { top: 0, wx: 0, wy: 0 };
  let pixels = 0;
  let minX = CANVAS;
  let minY = CANVAS;
  let maxX = -1;
  let maxY = -1;

  for (let py = 0; py < CANVAS; py += 1) {
    for (let px = 0; px < CANVAS; px += 1) {
      const hits = hitsAt(canvas, box, spec, px, py);
      const actual = canvas.get(px, py);
      if (hits.length === 0) {
        assert(actual === 0, `${item.name} r${rotation}: 像素 (${px},${py}) 不该被绘制，实际颜色 ${actual}`);
        continue;
      }
      assert(hits.length === 1, `${item.name} r${rotation}: 像素 (${px},${py}) 同时落在多个面上`);
      const hit = hits[0];
      assert(hit !== undefined, "命中记录缺失");
      pixels += 1;
      counts[hit.world] += 1;
      expected.add(`${hit.local}|${hit.u}|${hit.v}`);
      equal(
        actual,
        FACE_COLOR[hit.local],
        `${item.name} r${rotation}: 像素 (${px},${py}) 的面颜色不对`
      );
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
  }

  // 画布不能裁掉任何内容，否则上面的"缺失"检查会失效。
  assert(
    pixels === 0 || (minX >= 2 && minY >= 2 && maxX <= CANVAS - 3 && maxY <= CANVAS - 3),
    `${item.name} r${rotation}: 内容贴到画布边缘，测试画布太小`
  );

  equal(painted.size, expected.size, `${item.name} r${rotation}: paint 回调次数不对`);
  for (const key of expected) {
    assert(painted.has(key), `${item.name} r${rotation}: 缺少 paint(${key})`);
  }
  for (const key of painted) {
    assert(expected.has(key), `${item.name} r${rotation}: 多余的 paint(${key})`);
  }

  return { pixels, counts };
}

function checkPlane(
  name: string,
  z: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rotation: Rotation
): number {
  const canvas = new IsoCanvas(CANVAS, CANVAS, OX, OY, rotation);
  const seen = new Set<string>();
  canvas.plane(z, x0, y0, x1, y1, (lx, ly) => {
    seen.add(`${Math.floor(lx)}|${Math.floor(ly)}`);
    return 1;
  });

  const [ax, ay] = canvas.toWorld(x0, y0);
  const [bx, by] = canvas.toWorld(x1, y1);
  const X0 = Math.min(ax, bx);
  const X1 = Math.max(ax, bx);
  const Y0 = Math.min(ay, by);
  const Y1 = Math.max(ay, by);

  const expected = new Set<string>();
  let pixels = 0;
  for (let py = 0; py < CANVAS; py += 1) {
    for (let px = 0; px < CANVAS; px += 1) {
      const dx2 = 2 * (px - canvas.ox) + 1;
      const dy2 = 2 * (py - canvas.oy) + 1;
      const x4 = 2 * dy2 + 4 * z + dx2;
      const y4 = 2 * dy2 + 4 * z - dx2;
      const inside = x4 >= 4 * X0 && x4 < 4 * X1 && y4 >= 4 * Y0 && y4 < 4 * Y1;
      const actual = canvas.get(px, py);
      if (!inside) {
        assert(actual === 0, `${name} r${rotation}: 平面外的像素 (${px},${py}) 被绘制`);
        continue;
      }
      pixels += 1;
      equal(actual, 1, `${name} r${rotation}: 平面内的像素 (${px},${py}) 缺失`);
      const [lx, ly] = canvas.toLocal(x4 / 4, y4 / 4);
      expected.add(`${Math.floor(lx)}|${Math.floor(ly)}`);
    }
  }

  equal(seen.size, expected.size, `${name} r${rotation}: plane 回调次数不对`);
  for (const key of expected) {
    assert(seen.has(key), `${name} r${rotation}: 缺少 plane 回调 ${key}`);
  }
  for (const key of seen) {
    assert(expected.has(key), `${name} r${rotation}: 多余的 plane 回调 ${key}`);
  }
  return pixels;
}

test("box()：四个旋转方向逐像素等于参照光栅器", () => {
  for (const item of CASES) {
    for (const rotation of ROTATIONS) {
      const report = checkBox(item, rotation);
      assert(report.pixels > 0, `${item.name} r${rotation}: 一个像素都没有画`);
    }
  }
});

test("box()：每个面的像素数等于该面的理论面积", () => {
  for (const item of CASES) {
    for (const rotation of ROTATIONS) {
      const canvas = new IsoCanvas(CANVAS, CANVAS, OX, OY, rotation);
      const spec: BoxSpec = {
        x0: item.x0,
        y0: item.y0,
        z0: item.z0,
        x1: item.x1,
        y1: item.y1,
        z1: item.z1,
        mat: mat("walnut", 2)
      };
      const box = worldBoxOf(canvas, spec);
      const report = checkBox(item, rotation);
      equal(
        report.counts.top,
        (box.X1 - box.X0) * (box.Y1 - box.Y0),
        `${item.name} r${rotation}: 顶面像素数`
      );
      equal(
        report.counts.wx,
        (box.Y1 - box.Y0) * (box.z1 - box.z0),
        `${item.name} r${rotation}: 朝 +x 面像素数`
      );
      equal(
        report.counts.wy,
        (box.X1 - box.X0) * (box.z1 - box.z0),
        `${item.name} r${rotation}: 朝 +y 面像素数`
      );
    }
  }
});

test("box()：审查员复现的书架朝 +x 面恰好 5888 像素", () => {
  const item = CASES[0];
  assert(item !== undefined, "缺少书架用例");
  const report = checkBox(item, 0);
  equal(report.counts.wx, 5888, "书架正面像素数");
});

test("plane()：四个旋转方向逐像素等于参照光栅器", () => {
  for (const rotation of ROTATIONS) {
    const pixels = checkPlane("地毯", 0, -30, -20, 30, 20, rotation);
    assert(pixels > 0, `地毯 r${rotation}: 一个像素都没有画`);
    const raised = checkPlane("桌面贴花", 24, -8, -4, 8, 4, rotation);
    assert(raised > 0, `桌面贴花 r${rotation}: 一个像素都没有画`);
  }
});
