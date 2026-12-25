// 墙面物品：白板、门和乌贼海报。先在平面像素图里作画，再由等距投影贴到墙上。

import { PixelCanvas } from "../canvas";
import { colorOf, mat, type IsoCanvas as Canvas, type WallSide } from "../iso";
import type { RampName } from "../palette";
import type { SpriteDef } from "../registry";

function wallBox(
  side: WallSide,
  a0: number,
  a1: number,
  depth: number,
  z0: number,
  z1: number,
  ramp: RampName,
  step: number
): { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; mat: ReturnType<typeof mat> } {
  const m = mat(ramp, step);
  return side === "left"
    ? { x0: 0, x1: depth, y0: a0, y1: a1, z0, z1, mat: m }
    : { x0: a0, x1: a1, y0: 0, y1: depth, z0, z1, mat: m };
}

function paintTexture(
  c: Canvas,
  side: WallSide,
  a0: number,
  a1: number,
  z0: number,
  z1: number,
  tex: PixelCanvas
): void {
  c.wallPlane(side, a0, a1, z0, z1, (u, v) => tex.get(u, v) || undefined);
}

function whiteboardTexture(): PixelCanvas {
  const t = new PixelCanvas(64, 48);
  const frame = colorOf(mat("metal", 3));
  const frameLit = colorOf(mat("metal", 2));
  const board = colorOf(mat("paper", 0));
  const ink = colorOf(mat("ink", 3));
  const soft = colorOf(mat("ink", 1));
  const coral = colorOf(mat("coral", 2));
  const grid = colorOf(mat("metal", 4));
  t.rect(0, 0, 64, 48, frame);
  t.rect(0, 0, 64, 1, frameLit);
  t.rect(2, 2, 60, 44, board);
  // 左：小型网络图
  const nodes: readonly (readonly [number, number])[] = [
    [7, 12],
    [7, 26],
    [15, 8],
    [15, 19],
    [15, 30],
    [23, 13],
    [23, 25]
  ];
  const edges: readonly (readonly [number, number])[] = [
    [0, 2],
    [0, 3],
    [1, 3],
    [1, 4],
    [2, 5],
    [3, 5],
    [3, 6],
    [4, 6]
  ];
  for (const [a, b] of edges) {
    const p = nodes[a];
    const q = nodes[b];
    if (p && q) {
      t.line(p[0], p[1], q[0], q[1], soft);
    }
  }
  for (const [x, y] of nodes) {
    t.rect(x - 1, y - 1, 3, 3, ink);
  }
  // 中：损失曲线
  t.line(31, 9, 31, 35, grid);
  t.line(31, 35, 49, 35, grid);
  let prev = 11;
  for (let x = 32; x <= 48; x += 1) {
    const k = (x - 32) / 16;
    const y = Math.round(11 + 21 * (1 - Math.exp(-3.2 * k)));
    t.line(x - 1, prev, x, y, coral);
    prev = y;
  }
  for (let x = 33; x <= 47; x += 3) {
    t.set(x, 16, soft);
  }
  // 右：要点和便签
  for (let i = 0; i < 4; i += 1) {
    t.rect(53, 22 + i * 5, 2, 2, ink);
    t.rect(57, 22 + i * 5, 5 - (i % 2), 1, grid);
  }
  t.rect(53, 5, 5, 5, colorOf(mat("sun", 1)));
  t.rect(58, 7, 4, 4, colorOf(mat("rose", 1)));
  t.rect(53, 12, 4, 4, colorOf(mat("mint", 1)));
  return t;
}

function drawWhiteboard(c: Canvas, side: WallSide): void {
  paintTexture(c, side, -32, 32, 28, 76, whiteboardTexture());
  c.box(wallBox(side, -29, 29, 3, 26, 28, "metal", 2));
  const markers: readonly (readonly [number, RampName])[] = [
    [-20, "coral"],
    [-12, "ink"],
    [-4, "leaf"]
  ];
  for (const [a, ramp] of markers) {
    const b = wallBox(side, a, a + 5, 2, 28, 29, ramp, 2);
    c.box(b);
  }
  const eraser = wallBox(side, 12, 18, 2, 28, 30, "night", 2);
  c.box(eraser);
}

function doorTexture(): PixelCanvas {
  const t = new PixelCanvas(28, 66);
  const frame = colorOf(mat("walnut", 4));
  const slab = colorOf(mat("walnut", 2));
  const panel = colorOf(mat("walnut", 3));
  const lit = colorOf(mat("walnut", 1));
  t.rect(0, 0, 28, 66, frame);
  t.rect(2, 2, 24, 64, slab);
  for (const [y0, y1] of [
    [6, 28],
    [36, 60]
  ] as const) {
    t.rect(5, y0, 18, y1 - y0, panel);
    t.rect(5, y0, 18, 1, lit);
    t.rect(5, y0, 1, y1 - y0, lit);
    t.rect(5, y1 - 1, 18, 1, frame);
    t.rect(22, y0, 1, y1 - y0, frame);
  }
  // 门牌：一只小乌贼
  t.rect(9, 11, 10, 8, colorOf(mat("paper", 1)));
  t.rect(13, 12, 2, 2, colorOf(mat("rose", 2)));
  t.rect(12, 14, 4, 2, colorOf(mat("rose", 2)));
  t.set(12, 16, colorOf(mat("rose", 2)));
  t.set(15, 16, colorOf(mat("rose", 2)));
  t.set(13, 17, colorOf(mat("rose", 2)));
  t.set(14, 17, colorOf(mat("rose", 2)));
  // 把手
  t.rect(21, 30, 2, 5, colorOf(mat("metal", 3)));
  t.rect(19, 31, 3, 2, colorOf(mat("sun", 2)));
  t.rect(2, 65, 24, 1, colorOf(mat("metal", 4)));
  return t;
}

const POSTER_SQUID: readonly string[] = [
  ".....oo.....",
  "....oOOo....",
  "...oOOOOo...",
  "...oOOOOo...",
  "..oOOOOOOo..",
  "..oOOOOOOo..",
  ".oOOOooOOOo.",
  ".oOOooooOOo.",
  ".oOOOOOOOOo.",
  "..oOOOOOOo..",
  "...oOOOOo...",
  "..o.oOOo.o..",
  ".o..o..o..o.",
  "o...o..o...o",
  "....o..o...."
];

function posterTexture(): PixelCanvas {
  const t = new PixelCanvas(24, 40);
  t.rect(0, 0, 24, 40, colorOf(mat("walnut", 3)));
  t.rect(1, 1, 22, 38, colorOf(mat("teal", 3)));
  t.rect(1, 1, 22, 1, colorOf(mat("walnut", 1)));
  const map: Record<string, number> = {
    o: colorOf(mat("cream", 3)),
    O: colorOf(mat("cream", 1))
  };
  t.stamp(6, 9, POSTER_SQUID, map);
  // 几颗气泡
  for (const [x, y] of [
    [4, 30],
    [18, 8],
    [19, 28],
    [5, 6]
  ] as const) {
    t.set(x, y, colorOf(mat("ink", 1)));
  }
  t.rect(7, 30, 10, 1, colorOf(mat("cream", 2)));
  t.rect(9, 33, 6, 1, colorOf(mat("cream", 3)));
  return t;
}

function wallItem(
  key: string,
  side: WallSide,
  span: number,
  height: number,
  draw: (c: Canvas, side: WallSide) => void
): SpriteDef {
  return {
    key,
    kind: "wall",
    wallSide: side,
    span,
    height,
    draw: (c) => {
      draw(c, side);
    }
  };
}

/**
 * 挂钟在世界里紧贴第一扇窗（世界地图把它放在 x = 1 格，窗在 x = 2 格），
 * 按锚点居中绘制会有一半压在窗框上。画布原点同时决定绘制位置，
 * 所以只能把绘制范围沿墙向左挪 12 个子单位，画面才不会与窗重叠。
 * 世界模块把挂钟挪到窗与门之间的空位后，这个偏移可以去掉。
 */
const CLOCK_SHIFT = 12;

function clockTexture(): PixelCanvas {
  const t = new PixelCanvas(16, 16);
  const rim = colorOf(mat("ink", 4));
  const rimLit = colorOf(mat("ink", 3));
  const face = colorOf(mat("paper", 1));
  const hand = colorOf(mat("night", 2));
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      const dx = x + 0.5 - 8;
      const dy = y + 0.5 - 8;
      const d = dx * dx + dy * dy;
      if (d <= 56) {
        t.set(x, y, d <= 34 ? face : dx + dy > 0 ? rimLit : rim);
      }
    }
  }
  // 十点十分
  t.line(8, 8, 5, 5, hand);
  t.line(8, 8, 12, 4, hand);
  t.set(8, 8, colorOf(mat("coral", 2)));
  for (const [x, y] of [
    [8, 2],
    [8, 13],
    [2, 8],
    [13, 8]
  ] as const) {
    t.set(x, y, colorOf(mat("metal", 3)));
  }
  return t;
}

export const WALL_ITEM_SPRITES: readonly SpriteDef[] = [
  wallItem("whiteboard", "left", 64, 78, drawWhiteboard),
  wallItem("whiteboard-right", "right", 64, 78, drawWhiteboard),
  wallItem("door", "left", 28, 68, (c, side) => {
    paintTexture(c, side, -14, 14, 0, 66, doorTexture());
  }),
  wallItem("door-right", "right", 28, 68, (c, side) => {
    paintTexture(c, side, -14, 14, 0, 66, doorTexture());
  }),
  wallItem("wall-clock", "left", 16, 76, (c, side) => {
    paintTexture(c, side, -8 - CLOCK_SHIFT, 8 - CLOCK_SHIFT, 58, 74, clockTexture());
  }),
  wallItem("wall-clock-right", "right", 16, 76, (c, side) => {
    paintTexture(c, side, -8 - CLOCK_SHIFT, 8 - CLOCK_SHIFT, 58, 74, clockTexture());
  }),
  wallItem("decoration-squid-poster", "left", 24, 80, (c, side) => {
    paintTexture(c, side, -12, 12, 38, 78, posterTexture());
  }),
  wallItem("decoration-squid-poster-right", "right", 24, 80, (c, side) => {
    paintTexture(c, side, -12, 12, 38, 78, posterTexture());
  })
];
