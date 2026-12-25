// 等距像素光栅化。
//
// 坐标约定（子单位）：1 格地砖 = 32 子单位，1 子单位高度 = 1 像素。
// 投影：screenX = ox + (x - y)，screenY = oy + (x + y) / 2 - z。
// 所有面都按像素中心采样，并使用整数不等式判断归属，
// 因此 2:1 的斜线是干净的像素阶梯，相邻资源之间不会错位。
//
// 光照：光从右墙（y = 0）的窗户来。顶面最亮，朝 +x 的面（屏幕右侧）居中，朝 +y 的面（屏幕左侧）最暗。
// 家具定义写在局部坐标里，由 rotation 决定朝向；旋转只改变哪一面可见，明暗始终按世界方向计算。

import { PixelCanvas } from "./canvas";
import { RAMP_INDEX, RAMP_STEPS, type RampName } from "./palette";

export const TILE = 32;

export type Rotation = 0 | 90 | 180 | 270;
export type LocalFace = "top" | "px" | "nx" | "py" | "ny";
export type WallSide = "left" | "right";

export interface Mat {
  readonly ramp: RampName;
  readonly step: number;
}

export function mat(ramp: RampName, step = 2): Mat {
  return { ramp, step };
}

/** 调色板索引：色阶内偏移 delta 级，自动夹在 0..5。 */
export function colorOf(m: Mat, delta = 0): number {
  const step = Math.max(0, Math.min(RAMP_STEPS - 1, m.step + delta));
  return 1 + RAMP_INDEX[m.ramp] * RAMP_STEPS + step;
}

export interface BoxSpec {
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly x1: number;
  readonly y1: number;
  readonly z1: number;
  readonly mat: Mat;
  /** 顶面材质；null 表示不画顶面。 */
  readonly top?: Mat | null;
  /** 逐像素上色。返回调色板索引时不再自动明暗，返回 undefined 时回退到材质。 */
  readonly paint?: (face: LocalFace, u: number, v: number) => number | undefined;
  /** 侧面底部压暗的像素行数，模拟接地处的环境遮蔽。 */
  readonly ao?: number;
  /** 朝 +y 面的最前一条竖边提亮，模拟倒角。 */
  readonly bevel?: boolean;
}

export interface CylSpec {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly z0: number;
  readonly z1: number;
  readonly mat: Mat;
  /** 顶面材质；null 表示不画顶面。 */
  readonly cap?: Mat | null;
}

type Point = readonly [number, number];

export class IsoCanvas extends PixelCanvas {
  readonly ox: number;
  readonly oy: number;
  readonly rotation: Rotation;

  constructor(width: number, height: number, ox: number, oy: number, rotation: Rotation = 0) {
    super(width, height);
    this.ox = ox;
    this.oy = oy;
    this.rotation = rotation;
  }

  toWorld(lx: number, ly: number): Point {
    switch (this.rotation) {
      case 0:
        return [lx, ly];
      case 90:
        return [ly, -lx];
      case 180:
        return [-lx, -ly];
      case 270:
        return [-ly, lx];
    }
  }

  toLocal(x: number, y: number): Point {
    switch (this.rotation) {
      case 0:
        return [x, y];
      case 90:
        return [-y, x];
      case 180:
        return [-x, -y];
      case 270:
        return [y, -x];
    }
  }

  /** 世界坐标投影到像素坐标（可能是小数）。 */
  project(x: number, y: number, z: number): Point {
    return [this.ox + (x - y), this.oy + (x + y) / 2 - z];
  }

  /** 局部坐标投影到像素坐标。 */
  local(lx: number, ly: number, z: number): Point {
    const [x, y] = this.toWorld(lx, ly);
    return this.project(x, y, z);
  }

  private eachPixel(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    visit: (px: number, py: number) => void
  ): void {
    const left = Math.floor(Math.min(x0, x1)) - 1;
    const right = Math.ceil(Math.max(x0, x1)) + 1;
    const top = Math.floor(Math.min(y0, y1)) - 1;
    const bottom = Math.ceil(Math.max(y0, y1)) + 1;
    for (let py = top; py <= bottom; py += 1) {
      for (let px = left; px <= right; px += 1) {
        visit(px, py);
      }
    }
  }

  /**
   * 遍历若干投影点围成的像素包围盒。
   * 等距面在屏幕上都是平行四边形，极值点不一定落在"左上/右下"两个角上，
   * 所以必须取全部角点的最小值与最大值，否则会漏掉一整条斜边。
   */
  private eachPixelAround(points: readonly Point[], visit: (px: number, py: number) => void): void {
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const [x, y] of points) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    this.eachPixel(left, top, right, bottom, visit);
  }

  private resolve(
    spec: BoxSpec,
    face: LocalFace,
    u: number,
    v: number,
    delta: number,
    frontEdge: boolean
  ): number {
    if (spec.paint) {
      const painted = spec.paint(face, u, v);
      if (painted !== undefined) {
        return painted;
      }
    }
    let m = spec.mat;
    let shift = delta;
    if (face === "top" && spec.top) {
      m = spec.top;
    }
    if (face !== "top") {
      if (spec.ao !== undefined && v < spec.ao) {
        shift += 1;
      }
      if (spec.bevel && frontEdge) {
        shift -= 1;
      }
    }
    return colorOf(m, shift);
  }

  /** 轴对齐长方体：画顶面、朝 +y 面和朝 +x 面。 */
  box(spec: BoxSpec): void {
    const [ax, ay] = this.toWorld(spec.x0, spec.y0);
    const [bx, by] = this.toWorld(spec.x1, spec.y1);
    const X0 = Math.min(ax, bx);
    const X1 = Math.max(ax, bx);
    const Y0 = Math.min(ay, by);
    const Y1 = Math.max(ay, by);
    const { z0, z1 } = spec;

    if (spec.top !== null) {
      const corners = [
        this.project(X0, Y0, z1),
        this.project(X1, Y0, z1),
        this.project(X0, Y1, z1),
        this.project(X1, Y1, z1)
      ];
      this.eachPixelAround(corners, (px, py) => {
        const A = 2 * (px - this.ox) + 1;
        const B = 2 * (py - this.oy) + 1 + 2 * z1;
        const X4 = 2 * B + A;
        const Y4 = 2 * B - A;
        if (X4 < 4 * X0 || X4 >= 4 * X1 || Y4 < 4 * Y0 || Y4 >= 4 * Y1) {
          return;
        }
        const [lx, ly] = this.toLocal(X4 / 4, Y4 / 4);
        const u = Math.floor(lx) - spec.x0;
        const v = Math.floor(ly) - spec.y0;
        this.set(px, py, this.resolve(spec, "top", u, v, -1, false));
      });
    }

    // 朝 +y 的面（屏幕左下侧）：平面 Y = Y1，四角都要参与包围盒。
    {
      const corners = [
        this.project(X0, Y1, z1),
        this.project(X1, Y1, z1),
        this.project(X0, Y1, z0),
        this.project(X1, Y1, z0)
      ];
      this.eachPixelAround(corners, (px, py) => {
        const A = 2 * (px - this.ox) + 1;
        const B = 2 * (py - this.oy) + 1;
        const x2 = A + 2 * Y1;
        const z4 = A + 4 * Y1 - 2 * B;
        if (x2 < 2 * X0 || x2 >= 2 * X1 || z4 < 4 * z0 || z4 >= 4 * z1) {
          return;
        }
        const [lx, ly] = this.toLocal(x2 / 2, Y1);
        let face: LocalFace;
        let along: number;
        let origin: number;
        switch (this.rotation) {
          case 0:
            face = "py";
            along = lx;
            origin = spec.x0;
            break;
          case 90:
            face = "nx";
            along = ly;
            origin = spec.y0;
            break;
          case 180:
            face = "ny";
            along = lx;
            origin = spec.x0;
            break;
          case 270:
            face = "px";
            along = ly;
            origin = spec.y0;
            break;
        }
        const u = Math.floor(along) - origin;
        const v = Math.floor(z4 / 4) - z0;
        this.set(px, py, this.resolve(spec, face, u, v, 1, Math.floor(x2 / 2) === X1 - 1));
      });
    }

    // 朝 +x 的面（屏幕右下侧）：平面 X = X1。
    // 最高点是 (X1, Y0, z1)，最低点是 (X1, Y1, z0)，
    // 只取 (X1, Y1, z1) 与 (X1, Y0, z0) 会漏掉上下两条斜边。
    {
      const corners = [
        this.project(X1, Y0, z1),
        this.project(X1, Y1, z1),
        this.project(X1, Y0, z0),
        this.project(X1, Y1, z0)
      ];
      this.eachPixelAround(corners, (px, py) => {
        const A = 2 * (px - this.ox) + 1;
        const B = 2 * (py - this.oy) + 1;
        const y2 = 2 * X1 - A;
        const z4 = 4 * X1 - A - 2 * B;
        if (y2 < 2 * Y0 || y2 >= 2 * Y1 || z4 < 4 * z0 || z4 >= 4 * z1) {
          return;
        }
        const [lx, ly] = this.toLocal(X1, y2 / 2);
        let face: LocalFace;
        let along: number;
        let origin: number;
        switch (this.rotation) {
          case 0:
            face = "px";
            along = ly;
            origin = spec.y0;
            break;
          case 90:
            face = "py";
            along = lx;
            origin = spec.x0;
            break;
          case 180:
            face = "nx";
            along = ly;
            origin = spec.y0;
            break;
          case 270:
            face = "ny";
            along = lx;
            origin = spec.x0;
            break;
        }
        const u = Math.floor(along) - origin;
        const v = Math.floor(z4 / 4) - z0;
        this.set(px, py, this.resolve(spec, face, u, v, 0, false));
      });
    }
  }

  /** 按先低后高、再由远及近的顺序画一组长方体。 */
  boxes(specs: readonly BoxSpec[]): void {
    const ordered = specs
      .map((spec) => {
        const [ax, ay] = this.toWorld(spec.x0, spec.y0);
        const [bx, by] = this.toWorld(spec.x1, spec.y1);
        const depth = (ax + bx + ay + by) / 4;
        return { spec, key: spec.z0 * 1000 + depth };
      })
      .sort((a, b) => a.key - b.key);
    for (const item of ordered) {
      this.box(item.spec);
    }
  }

  /** 竖直圆柱：侧面按受光方向分带，顶面是 2:1 椭圆。 */
  cyl(spec: CylSpec): void {
    const [wx, wy] = this.toWorld(spec.cx, spec.cy);
    const [sx, sy] = this.project(wx, wy, 0);
    const a = spec.r * Math.SQRT2;
    const b = spec.r / Math.SQRT2;
    const left = Math.floor(sx - a) - 1;
    const right = Math.ceil(sx + a) + 1;
    for (let px = left; px <= right; px += 1) {
      const dx = px + 0.5 - sx;
      const t = dx / a;
      if (t <= -1 || t >= 1) {
        continue;
      }
      const front = b * Math.sqrt(1 - t * t);
      const start = Math.ceil(sy + front - spec.z1 - 0.5);
      const end = Math.ceil(sy + front - spec.z0 - 0.5);
      let delta = 0;
      if (t > 0.55) {
        delta = -1;
      } else if (t <= -0.3) {
        delta = 1;
      }
      if (t <= -0.72) {
        delta = 2;
      }
      for (let py = start; py < end; py += 1) {
        this.set(px, py, colorOf(spec.mat, delta));
      }
    }
    if (spec.cap !== null) {
      const cap = spec.cap ?? spec.mat;
      const cy = sy - spec.z1;
      const top = Math.floor(cy - b) - 1;
      const bottom = Math.ceil(cy + b) + 1;
      for (let py = top; py <= bottom; py += 1) {
        for (let px = left; px <= right; px += 1) {
          const nx = (px + 0.5 - sx) / a;
          const ny = (py + 0.5 - cy) / b;
          if (nx * nx + ny * ny <= 1) {
            this.set(px, py, colorOf(cap, -1));
          }
        }
      }
    }
  }

  /** 高度 z 的水平面上的任意形状。test 收到局部坐标，返回调色板索引或 undefined。 */
  plane(
    z: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    test: (lx: number, ly: number) => number | undefined
  ): void {
    const [ax, ay] = this.toWorld(x0, y0);
    const [bx, by] = this.toWorld(x1, y1);
    const X0 = Math.min(ax, bx);
    const X1 = Math.max(ax, bx);
    const Y0 = Math.min(ay, by);
    const Y1 = Math.max(ay, by);
    const [px0, py0] = this.project(X0, Y1, z);
    const [px1] = this.project(X1, Y0, z);
    const [qx0, qy0] = this.project(X0, Y0, z);
    const [qx1, qy1] = this.project(X1, Y1, z);
    this.eachPixel(
      Math.min(px0, qx0),
      Math.min(py0, qy0),
      Math.max(px1, qx1),
      Math.max(qy1, qy1),
      (px, py) => {
        const A = 2 * (px - this.ox) + 1;
        const B = 2 * (py - this.oy) + 1 + 2 * z;
        const X4 = 2 * B + A;
        const Y4 = 2 * B - A;
        if (X4 < 4 * X0 || X4 >= 4 * X1 || Y4 < 4 * Y0 || Y4 >= 4 * Y1) {
          return;
        }
        const [lx, ly] = this.toLocal(X4 / 4, Y4 / 4);
        const color = test(lx, ly);
        if (color !== undefined) {
          this.set(px, py, color);
        }
      }
    );
  }

  /**
   * 贴在墙面上的平面。side=left 表示左墙，side=right 表示右墙；
   * 画布原点是墙脚中心，所以墙面在局部坐标的 x = 0 或 y = 0 处。
   * a 是沿墙方向的世界坐标，u 从屏幕左端数起，v 从最上面一行数起。
   * inset 让平面退进墙里若干子单位，用来表现窗洞的进深。
   */
  wallPlane(
    side: WallSide,
    a0: number,
    a1: number,
    z0: number,
    z1: number,
    paint: (u: number, v: number) => number | undefined,
    inset = 0
  ): void {
    if (side === "left") {
      const xp = -inset;
      const [px0, py0] = this.project(xp, a1, z1);
      const [px1, py1] = this.project(xp, a0, z0);
      const [qx0, qy0] = this.project(xp, a0, z1);
      const [qx1, qy1] = this.project(xp, a1, z0);
      this.eachPixel(
        Math.min(px0, px1, qx0, qx1),
        Math.min(py0, py1, qy0, qy1),
        Math.max(px0, px1, qx0, qx1),
        Math.max(py0, py1, qy0, qy1),
        (px, py) => {
        const A = 2 * (px - this.ox) + 1;
        const B = 2 * (py - this.oy) + 1;
        const y2 = 2 * xp - A;
        const z4 = 4 * xp - A - 2 * B;
        if (y2 < 2 * a0 || y2 >= 2 * a1 || z4 < 4 * z0 || z4 >= 4 * z1) {
          return;
        }
        const y = Math.floor(y2 / 2);
        const z = Math.floor(z4 / 4);
        const color = paint(a1 - 1 - y, z1 - 1 - z);
        if (color !== undefined) {
          this.set(px, py, color);
        }
      }
      );
    } else {
      const yp = -inset;
      const [px0, py0] = this.project(a0, yp, z1);
      const [px1, py1] = this.project(a1, yp, z0);
      const [qx0, qy0] = this.project(a1, yp, z1);
      const [qx1, qy1] = this.project(a0, yp, z0);
      this.eachPixel(
        Math.min(px0, px1, qx0, qx1),
        Math.min(py0, py1, qy0, qy1),
        Math.max(px0, px1, qx0, qx1),
        Math.max(py0, py1, qy0, qy1),
        (px, py) => {
        const A = 2 * (px - this.ox) + 1;
        const B = 2 * (py - this.oy) + 1;
        const x2 = A + 2 * yp;
        const z4 = A + 4 * yp - 2 * B;
        if (x2 < 2 * a0 || x2 >= 2 * a1 || z4 < 4 * z0 || z4 >= 4 * z1) {
          return;
        }
        const x = Math.floor(x2 / 2);
        const z = Math.floor(z4 / 4);
        const color = paint(x - a0, z1 - 1 - z);
        if (color !== undefined) {
          this.set(px, py, color);
        }
      }
      );
    }
  }

  /** 在局部坐标 (lx, ly, z) 处盖章，图案底部中心对齐该点。 */
  stampAt(
    lx: number,
    ly: number,
    z: number,
    rows: readonly string[],
    map: Readonly<Record<string, number>>,
    flip = false
  ): void {
    const [sx, sy] = this.local(lx, ly, z);
    const width = rows[0]?.length ?? 0;
    this.stamp(Math.round(sx) - Math.floor(width / 2), Math.round(sy) - rows.length + 1, rows, map, flip);
  }

  /** 屏幕空间多边形填充（像素中心采样，奇偶规则）。 */
  poly(points: readonly Point[], color: number): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of points) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    for (let py = Math.floor(minY); py <= Math.ceil(maxY); py += 1) {
      for (let px = Math.floor(minX); px <= Math.ceil(maxX); px += 1) {
        const cx = px + 0.5;
        const cy = py + 0.5;
        let inside = false;
        for (let i = 0; i < points.length; i += 1) {
          const [x0, y0] = points[i] ?? [0, 0];
          const [x1, y1] = points[(i + 1) % points.length] ?? [0, 0];
          if (y0 > cy !== y1 > cy && cx < ((x1 - x0) * (cy - y0)) / (y1 - y0) + x0) {
            inside = !inside;
          }
        }
        if (inside) {
          this.set(px, py, color);
        }
      }
    }
  }
}
