// 办公家具：书桌、办公椅、沙发、书架、会议桌、凳子、咖啡吧、复古电脑和落地灯。
// 局部坐标：占地中心为原点，+y 是家具正面（朝向使用者或房间的一侧）。

import {
  DESK_SURFACE_Z,
  DESK_TOP,
  KEYBOARD_BOX,
  MONITOR_BASE,
  MONITOR_NECK,
  MONITOR_PANEL,
  MONITOR_SIDE,
  MONITOR_SIDE_BASE
} from "../../keyboard";
import { colorOf, mat, type BoxSpec, type IsoCanvas as Canvas, type Mat } from "../iso";
import { hash2 } from "../rng";
import type { SpriteDef } from "../registry";

const B = (
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  m: Mat,
  extra: Partial<BoxSpec> = {}
): BoxSpec => ({ x0, y0, z0, x1, y1, z1, mat: m, ...extra });

type ScreenPaint = (u: number, v: number, w: number, h: number) => number;

/** 显示器：屏幕朝 +y。screen 负责屏幕内容，u 从左数、v 从上数。 */
function monitor(
  c: Canvas,
  x0: number,
  x1: number,
  y: number,
  z0: number,
  z1: number,
  screen: ScreenPaint
): void {
  const w = x1 - x0;
  const h = z1 - z0;
  c.box(
    B(x0, y, z0, x1, y + 2, z1, mat("night", 2), {
      paint: (face, u, v) => {
        if (face !== "py") {
          return undefined;
        }
        if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) {
          return colorOf(mat("night", 2));
        }
        return screen(u - 1, v - 1, w - 2, h - 2);
      }
    })
  );
}

/** 键盘：浅色键帽排在深色底板上。 */
function keyboard(c: Canvas, x0: number, y0: number, x1: number, y1: number, z: number): void {
  c.box(
    B(x0, y0, z, x1, y1, z + 2, mat("paper", 4), {
      top: mat("paper", 4),
      paint: (face, u, v) => {
        if (face !== "top") {
          return undefined;
        }
        if (v === 0 || v >= y1 - y0 - 1 || u === 0 || u >= x1 - x0 - 1) {
          return colorOf(mat("paper", 4));
        }
        return u % 2 === 1 ? colorOf(mat("paper", 1)) : colorOf(mat("paper", 3));
      }
    })
  );
}

function mug(c: Canvas, cx: number, cy: number, z: number, m: Mat): void {
  c.box(B(cx + 2, cy - 1, z + 2, cx + 4, cy + 1, z + 5, m, { top: null }));
  c.cyl({ cx, cy, r: 3, z0: z, z1: z + 7, mat: m, cap: mat("umber", 4) });
}

function screenBase(u: number, v: number, w: number, h: number): number {
  void u;
  void v;
  void w;
  void h;
  return colorOf(mat("screen", 2));
}

// 三块屏幕分别对应三种工作：概览、代码、复查清单。
const screenOverview: ScreenPaint = (u, v, w, h) => {
  if (v === 0) {
    return colorOf(mat("screen", 3));
  }
  if (v >= 2 && v <= 5) {
    const card = Math.floor(u / 7);
    if (u % 7 < 6 && card < 3) {
      if (v === 2) {
        return colorOf(mat(card === 0 ? "ink" : card === 1 ? "sun" : "leaf", 2));
      }
      return colorOf(mat("screen", 1));
    }
  }
  if (v >= 8 && v < h - 1) {
    const t = (u / Math.max(1, w - 1)) * 5;
    const curve = h - 3 - Math.floor(t - Math.floor(t * 0.5));
    if (v === curve || (u % 2 === 0 && v === h - 2)) {
      return colorOf(mat("mint", 2));
    }
  }
  return screenBase(u, v, w, h);
};

const CODE_COLORS: readonly Mat[] = [
  mat("mint", 2),
  mat("sun", 2),
  mat("coral", 2),
  mat("ink", 1),
  mat("paper", 3),
  mat("rose", 2)
];

function codeScreen(seed: number): ScreenPaint {
  return (u, v, w, h) => {
    if (v === 0) {
      return colorOf(mat("screen", 3));
    }
    if (v === h - 1) {
      return colorOf(mat("screen", 3));
    }
    const row = v - 1;
    const indent = hash2(seed, row) % 3;
    const length = 3 + (hash2(seed + 11, row) % Math.max(1, w - indent - 4));
    if (u === indent + length && row === 5) {
      return colorOf(mat("paper", 1));
    }
    if (u >= indent && u < indent + length && u % 2 === 0) {
      return colorOf(CODE_COLORS[hash2(seed + 23, row) % CODE_COLORS.length] ?? mat("mint", 2));
    }
    return screenBase(u, v, w, h);
  };
}

const screenReview: ScreenPaint = (u, v, w, h) => {
  if (v === 0) {
    return colorOf(mat("screen", 3));
  }
  const half = Math.floor(w / 2);
  if (u === half) {
    return colorOf(mat("screen", 3));
  }
  const row = v - 2;
  if (row >= 0 && row % 3 === 0) {
    const side = u < half ? 0 : 1;
    const mark = hash2(77, row + side * 31) % 3;
    const local = u < half ? u : u - half - 1;
    if (local === 0) {
      return colorOf(mat(mark === 0 ? "leaf" : mark === 1 ? "coral" : "metal", 2));
    }
    if (local >= 2 && local < half - 3 && local % 2 === 0) {
      return colorOf(mat(mark === 0 ? "leaf" : mark === 1 ? "coral" : "paper", 4));
    }
  }
  if (v === h - 2 && u >= w - 5 && u <= w - 2) {
    const k = u - (w - 5);
    if (k === 0 || k === 1 || (k === 2 && v === h - 2) || (k === 3 && v === h - 3)) {
      return colorOf(mat("leaf", 2));
    }
  }
  return screenBase(u, v, w, h);
};

function drawerPaint(face: string, u: number, v: number): number | undefined {
  if (face !== "py") {
    return undefined;
  }
  if (v === 6 || v === 12) {
    return colorOf(mat("walnut", 4));
  }
  if ((v === 3 || v === 9 || v === 15) && u >= 2 && u <= 5) {
    return colorOf(mat("metal", 1));
  }
  return undefined;
}

function drawDesk(c: Canvas, variant: "assistant" | "researcher" | "reviewer"): void {
  c.boxes([
    B(-30, -12, 0, -27, 12, 17, mat("walnut", 3), { ao: 2 }),
    B(22, -12, 2, 30, 12, 17, mat("walnut", 2), { ao: 2, paint: drawerPaint }),
    B(-27, -12, 8, 22, -10, 17, mat("walnut", 3)),
    B(DESK_TOP.x0, DESK_TOP.y0, DESK_TOP.z0, DESK_TOP.x1, DESK_TOP.y1, DESK_TOP.z1, mat("birch", 2), { top: mat("birch", 1) })
  ]);

  if (variant === "assistant") {
    // 显示器：概览面板
    c.box(B(MONITOR_BASE.x0, MONITOR_BASE.y0, MONITOR_BASE.z0, MONITOR_BASE.x1, MONITOR_BASE.y1, MONITOR_BASE.z1, mat("metal", 3)));
    c.box(B(MONITOR_NECK.x0, MONITOR_NECK.y0, MONITOR_NECK.z0, MONITOR_NECK.x1, MONITOR_NECK.y1, MONITOR_NECK.z1, mat("metal", 3)));
    monitor(c, MONITOR_PANEL.x0, MONITOR_PANEL.x1, MONITOR_PANEL.y0, MONITOR_PANEL.z0, MONITOR_PANEL.z1, screenOverview);
    keyboard(c, KEYBOARD_BOX.x0, KEYBOARD_BOX.y0, KEYBOARD_BOX.x1, KEYBOARD_BOX.y1, DESK_SURFACE_Z);
    c.box(B(27, 4, 20, 30, 8, 21, mat("paper", 2)));
    // 台灯：墨蓝灯罩
    c.cyl({ cx: -24, cy: -6, r: 3, z0: 20, z1: 21, mat: mat("metal", 3) });
    c.box(B(-25, -7, 21, -23, -5, 33, mat("metal", 3)));
    c.box(B(-29, -8, 31, -22, -3, 35, mat("ink", 2), { top: mat("ink", 1) }));
    c.box(B(-28, -7, 30, -23, -4, 31, mat("sun", 1)));
    // 一摞笔记本、一只白瓷杯和一只相框
    c.box(B(-16, -4, 20, -10, 3, 22, mat("ink", 3), { top: mat("ink", 2) }));
    c.box(B(-15, -3, 22, -11, 2, 23, mat("coral", 2), { top: mat("coral", 1) }));
    mug(c, -9, 8, 20, mat("paper", 2));
    c.box(
      B(-12, -10, 20, -5, -9, 27, mat("walnut", 3), {
        paint: (face, u, v) =>
          face === "py" && u >= 1 && u < 6 && v >= 1 && v < 6
            ? colorOf(mat(u === 3 && v === 3 ? "rose" : "cream", u === 3 && v === 3 ? 2 : 1))
            : undefined
      })
    );
  } else if (variant === "researcher") {
    // 主显示器：代码；左侧一块竖屏
    c.box(B(MONITOR_BASE.x0, MONITOR_BASE.y0, MONITOR_BASE.z0, MONITOR_BASE.x1, MONITOR_BASE.y1, MONITOR_BASE.z1, mat("metal", 3)));
    c.box(B(MONITOR_NECK.x0, MONITOR_NECK.y0, MONITOR_NECK.z0, MONITOR_NECK.x1, MONITOR_NECK.y1, MONITOR_NECK.z1, mat("metal", 3)));
    monitor(c, MONITOR_PANEL.x0, MONITOR_PANEL.x1, MONITOR_PANEL.y0, MONITOR_PANEL.z0, MONITOR_PANEL.z1, codeScreen(5));
    c.box(B(MONITOR_SIDE_BASE.x0, MONITOR_SIDE_BASE.y0, MONITOR_SIDE_BASE.z0, MONITOR_SIDE_BASE.x1, MONITOR_SIDE_BASE.y1, MONITOR_SIDE_BASE.z1, mat("metal", 3)));
    monitor(c, MONITOR_SIDE.x0, MONITOR_SIDE.x1, MONITOR_SIDE.y0, MONITOR_SIDE.z0, MONITOR_SIDE.z1, codeScreen(41));
    keyboard(c, KEYBOARD_BOX.x0, KEYBOARD_BOX.y0, KEYBOARD_BOX.x1, KEYBOARD_BOX.y1, DESK_SURFACE_Z);
    c.box(B(27, 4, 20, 30, 8, 21, mat("paper", 2)));
    // 能量饮料、便签、仙人掌和一只小黄鸭
    c.cyl({ cx: -14, cy: 7, r: 2, z0: 20, z1: 29, mat: mat("teal", 2), cap: mat("metal", 1) });
    c.box(B(4, -10, 34, 6, -9, 36, mat("sun", 1), { top: null }));
    c.box(B(4, -10, 30, 6, -9, 32, mat("rose", 1), { top: null }));
    c.cyl({ cx: -25, cy: -5, r: 2.5, z0: 20, z1: 24, mat: mat("clay", 2) });
    c.stampAt(-25, -5, 24, ["..g..", ".gGg.", "gGGGg", ".gGg.", "..g.."], {
      g: colorOf(mat("leaf", 3)),
      G: colorOf(mat("leaf", 2))
    });
    c.stampAt(-26, 6, 20, ["..yy..", ".yyyy.", "yyoyy.", "yyyyy.", ".yyy.."], {
      y: colorOf(mat("sun", 2)),
      o: colorOf(mat("orange", 3))
    });
  } else {
    // 显示器：复查清单
    c.box(B(MONITOR_BASE.x0, MONITOR_BASE.y0, MONITOR_BASE.z0, MONITOR_BASE.x1, MONITOR_BASE.y1, MONITOR_BASE.z1, mat("metal", 3)));
    c.box(B(MONITOR_NECK.x0, MONITOR_NECK.y0, MONITOR_NECK.z0, MONITOR_NECK.x1, MONITOR_NECK.y1, MONITOR_NECK.z1, mat("metal", 3)));
    monitor(c, MONITOR_PANEL.x0, MONITOR_PANEL.x1, MONITOR_PANEL.y0, MONITOR_PANEL.z0, MONITOR_PANEL.z1, screenReview);
    keyboard(c, KEYBOARD_BOX.x0, KEYBOARD_BOX.y0, KEYBOARD_BOX.x1, KEYBOARD_BOX.y1, DESK_SURFACE_Z);
    c.box(B(27, 4, 20, 30, 8, 21, mat("paper", 2)));
    // 台灯：青色灯罩
    c.cyl({ cx: -24, cy: -6, r: 3, z0: 20, z1: 21, mat: mat("metal", 3) });
    c.box(B(-25, -7, 21, -23, -5, 32, mat("metal", 3)));
    c.box(B(-29, -8, 30, -22, -3, 34, mat("teal", 2), { top: mat("teal", 1) }));
    c.box(B(-28, -7, 29, -23, -4, 30, mat("sun", 1)));
    // 一叠待审的文档、笔筒、印泥和青色马克杯
    c.box(
      B(-16, -6, 20, -8, 3, 23, mat("paper", 2), {
        top: mat("paper", 0),
        paint: (face, u, v) => (face === "top" && v % 3 === 1 && u > 0 && u < 6 ? colorOf(mat("metal", 3)) : undefined)
      })
    );
    c.cyl({ cx: -4, cy: -8, r: 2.5, z0: 20, z1: 27, mat: mat("ink", 3) });
    c.box(B(-5, -9, 27, -4, -8, 31, mat("coral", 2), { top: null }));
    c.box(B(-3, -8, 27, -2, -7, 30, mat("sun", 2), { top: null }));
    c.box(B(-9, 5, 20, -3, 10, 22, mat("coral", 3), { top: mat("coral", 2) }));
    c.cyl({ cx: -6, cy: 7, r: 2, z0: 22, z1: 26, mat: mat("walnut", 2) });
    mug(c, -14, 8, 20, mat("teal", 2));
  }
}

// 办公椅拆成两张图：底座和坐垫先画，靠背单独一张。
// 有人坐下时靠背在镜头和人物之间，必须画在人物之后，否则人物会被坐垫盖住。
function drawChairBase(c: Canvas, fabric: Mat): void {
  c.cyl({ cx: 0, cy: 0, r: 9, z0: 0, z1: 2, mat: mat("metal", 4) });
  c.cyl({ cx: 0, cy: 0, r: 2, z0: 2, z1: 12, mat: mat("metal", 3), cap: null });
  c.boxes([
    B(-8, -8, 12, 8, 8, 16, fabric),
    B(-10, -4, 16, -8, 6, 22, mat("metal", 4)),
    B(8, -4, 16, 10, 6, 22, mat("metal", 4))
  ]);
}

function drawChairBack(c: Canvas, fabric: Mat): void {
  c.box(B(-7, 7, 14, 7, 10, 25, fabric, { top: fabric }));
}

function drawSofa(c: Canvas): void {
  const fabric = mat("teal", 2);
  const dark = mat("teal", 3);
  c.boxes([
    B(-30, -13, 0, 30, 13, 9, dark, { ao: 2 }),
    B(-30, -13, 9, 30, -6, 30, fabric),
    B(-27, -6, 9, -1, 13, 14, fabric, { top: mat("teal", 1) }),
    B(1, -6, 9, 27, 13, 14, fabric, { top: mat("teal", 1) }),
    B(-32, -13, 0, -27, 13, 20, dark, { ao: 2 }),
    B(27, -13, 0, 32, 13, 20, dark, { ao: 2 }),
    // 靠垫
    B(-25, -5, 14, -15, 0, 23, mat("coral", 2), { top: mat("coral", 1) })
  ]);
}

const BOOK_MATS: readonly Mat[] = [
  mat("coral", 2),
  mat("ink", 3),
  mat("mustard", 2),
  mat("teal", 3),
  mat("cream", 3),
  mat("plum", 3),
  mat("leaf", 3),
  mat("paper", 3),
  mat("rose", 3),
  mat("denim", 3)
];

/** 书架里的一摞色块：每块从层板顶面往上，top 是它的上边界（不含），与 paint 的 v 同一坐标系。 */
interface ShelfBlock {
  readonly color: number;
  readonly top: number;
}

/** 一列书：竖排书脊是一块，横放的一摞是几块依次叠起来。 */
interface ShelfCell {
  readonly blocks: readonly ShelfBlock[];
}

function emptyShelfRow(width: number): ShelfCell[] {
  return Array.from({ length: width }, () => ({ blocks: [] }));
}

/**
 * 往一层书架的某一格里摆书：竖排书脊，偶尔横放一摞。
 * 每层必须传入自己的 row 数组，层与层之间不能共用，否则后写的层会覆盖先写的层。
 */
function fillShelfRow(row: ShelfCell[], from: number, to: number, floor: number, seed: number): void {
  let u = from;
  let index = 0;
  while (u < to) {
    const h = hash2(seed, index);
    if (h % 9 === 0 && to - u >= 12) {
      // 横放的一摞：三本叠起来，最上面一本略窄
      const blocks: ShelfBlock[] = [];
      for (let k = 0; k < 3; k += 1) {
        const m = BOOK_MATS[hash2(seed + 5, index * 3 + k) % BOOK_MATS.length] ?? mat("ink", 3);
        blocks.push({ color: colorOf(m, k === 2 ? -1 : 0), top: floor + 2 + (k + 1) * 4 });
      }
      for (let x = u; x < u + 12 && x < to; x += 1) {
        const inset = x < u + 2 || x >= u + 10;
        row[x] = { blocks: inset ? blocks.slice(0, 2) : blocks };
      }
      u += 13;
    } else {
      const width = 2 + (h % 3);
      const m = BOOK_MATS[(h >>> 3) % BOOK_MATS.length] ?? mat("ink", 3);
      const height = 10 + ((h >>> 7) % 6);
      const lean = h % 7 === 0 ? 1 : 0;
      for (let x = u; x < u + width && x < to; x += 1) {
        row[x] = {
          blocks: [
            {
              color: colorOf(m, x === u ? -1 : 0),
              top: floor + 2 + height - (lean && x === u + width - 1 ? 1 : 0)
            }
          ]
        };
      }
      u += width;
    }
    index += 1;
  }
}

/** 取某一列在高度 v 处的颜色；没有书的地方露出背板。 */
function shelfColor(cell: ShelfCell | undefined, v: number): number {
  if (cell) {
    for (const block of cell.blocks) {
      if (v < block.top) {
        return block.color;
      }
    }
  }
  return colorOf(mat("walnut", 5));
}

/** 三层层板的下沿（v）与每层的书格范围：层板占 2 像素，两侧立板各 2 像素。 */
const SHELF_FLOORS: readonly number[] = [2, 22, 42];
const SHELF_BOARDS: readonly (readonly [number, number])[] = [
  [20, 22],
  [40, 42]
];

function shelfLevel(v: number): number {
  return v < 20 ? 0 : v < 40 ? 1 : 2;
}

function isShelfBoard(v: number): boolean {
  return v < 2 || v >= 62 || SHELF_BOARDS.some(([from, to]) => v >= from && v < to);
}

const SQUID_PLUSH: readonly string[] = [
  "....rrr....",
  "...rRRRr...",
  "..rRRRRRr..",
  "..rRRRRRr..",
  ".rRRRRRRRr.",
  ".rRwwRwwRr.",
  ".rRwkRwkRr.",
  ".rRRRRRRRr.",
  "..rRRRRRr..",
  ".r.rRrRr.r.",
  "r..r.r.r..r"
];

const PLUSH_MAP: Readonly<Record<string, number>> = {
  r: colorOf(mat("rose", 2)),
  R: colorOf(mat("rose", 1)),
  w: colorOf(mat("paper", 0)),
  k: colorOf(mat("night", 2))
};

function drawBookshelf(c: Canvas): void {
  const W = 62;
  const H = 64;
  // 每层各自生成一整排书，层与层之间不共用数组。
  const rows = SHELF_FLOORS.map((floor, level) => {
    const row = emptyShelfRow(W);
    fillShelfRow(row, 2, 30, floor, 100 + level * 17);
    fillShelfRow(row, 32, 60, floor, 300 + level * 29);
    return row;
  });
  c.box(
    B(-31, -11, 0, 31, 9, H, mat("walnut", 2), {
      top: mat("walnut", 1),
      ao: 2,
      paint: (face, u, v) => {
        if (face !== "py") {
          return undefined;
        }
        // 层板、顶板、底板、中间立板和两侧立板
        if (isShelfBoard(v) || (u >= 30 && u < 32) || u < 2 || u >= 60) {
          return colorOf(mat("walnut", 3));
        }
        return shelfColor(rows[shelfLevel(v)]?.[u], v);
      }
    })
  );
  // 柜顶：小盆栽、乌贼玩偶和文件盒
  c.cyl({ cx: -22, cy: -2, r: 4, z0: H, z1: H + 6, mat: mat("clay", 2), cap: mat("umber", 4) });
  c.stampAt(-22, -2, H + 6, [".g...g.", "gGg.gGg", ".gGgGg.", "..gGg..", ".gGGg..", "gGGGg..", ".ggg..."], {
    g: colorOf(mat("leaf", 3)),
    G: colorOf(mat("leaf", 2))
  });
  c.stampAt(2, 0, H, SQUID_PLUSH, PLUSH_MAP);
  c.box(B(17, -7, H, 28, 3, H + 9, mat("ink", 3), { top: mat("ink", 2) }));
  c.box(B(19, 3, H + 3, 26, 4, H + 6, mat("paper", 1), { top: null }));
}

function drawMeetingTable(c: Canvas): void {
  c.cyl({ cx: 0, cy: 0, r: 9, z0: 0, z1: 2, mat: mat("metal", 4) });
  c.cyl({ cx: 0, cy: 0, r: 2.5, z0: 2, z1: 19, mat: mat("metal", 3), cap: null });
  c.cyl({ cx: 0, cy: 0, r: 15, z0: 19, z1: 22, mat: mat("birch", 2), cap: mat("birch", 1) });
  // 笔记本电脑
  c.box(B(-6, -2, 22, 4, 6, 23, mat("metal", 2)));
  monitor(c, -6, 4, -4, 23, 32, codeScreen(91));
  // 两只杯子和一本笔记本
  c.cyl({ cx: 9, cy: -5, r: 2.5, z0: 22, z1: 28, mat: mat("paper", 2), cap: mat("umber", 4) });
  c.cyl({ cx: -10, cy: 5, r: 2.5, z0: 22, z1: 28, mat: mat("coral", 2), cap: mat("umber", 4) });
  c.box(B(5, 2, 22, 12, 9, 23, mat("ink", 3), { top: mat("ink", 2) }));
}

function drawStool(c: Canvas, fabric: Mat): void {
  c.cyl({ cx: 0, cy: 0, r: 6, z0: 0, z1: 2, mat: mat("metal", 4) });
  c.cyl({ cx: 0, cy: 0, r: 1.5, z0: 2, z1: 12, mat: mat("metal", 3), cap: null });
  c.cyl({ cx: 0, cy: 0, r: 7, z0: 12, z1: 15, mat: fabric });
}

function drawCoffeeBar(c: Canvas): void {
  c.boxes([
    B(-15, -14, 0, 15, 10, 20, mat("walnut", 2), {
      ao: 2,
      paint: (face, u, v) => {
        if (face !== "py") {
          return undefined;
        }
        if (u === 15 || u === 14) {
          return colorOf(mat("walnut", 4));
        }
        if (v === 17 && (u === 4 || u === 5 || u === 24 || u === 25)) {
          return colorOf(mat("metal", 1));
        }
        return undefined;
      }
    }),
    B(-16, -15, 20, 16, 11, 22, mat("birch", 2), { top: mat("birch", 1) }),
    // 咖啡机
    B(-14, -13, 22, -3, -4, 40, mat("metal", 3), {
      top: mat("metal", 2),
      paint: (face, u, v) => {
        if (face !== "py") {
          return undefined;
        }
        if (v >= 14 && v <= 16 && u >= 2 && u <= 8) {
          return colorOf(mat("screen", 2));
        }
        if (v === 15 && u >= 4 && u <= 6) {
          return colorOf(mat("sun", 1));
        }
        if (v >= 4 && v <= 11 && u >= 3 && u <= 7) {
          return colorOf(mat("night", 3));
        }
        if (v === 13 && u === 9) {
          return colorOf(mat("coral", 2));
        }
        return undefined;
      }
    }),
    B(-9, -4, 22, -7, -2, 23, mat("metal", 4))
  ]);
  // 咖啡机下接咖啡的杯子
  c.cyl({ cx: -8, cy: -2, r: 2, z0: 23, z1: 27, mat: mat("paper", 1), cap: mat("umber", 3) });
  // 玻璃水壶和两只叠放的杯子
  c.cyl({ cx: 6, cy: -7, r: 4, z0: 22, z1: 32, mat: mat("ink", 1), cap: mat("ink", 0) });
  c.cyl({ cx: 9, cy: 4, r: 2.5, z0: 22, z1: 28, mat: mat("mustard", 2), cap: mat("umber", 4) });
  c.cyl({ cx: 3, cy: 5, r: 2.5, z0: 22, z1: 28, mat: mat("paper", 2), cap: mat("umber", 4) });
}

function drawRetroComputer(c: Canvas): void {
  c.boxes([
    B(-13, -11, 0, -11, -9, 16, mat("walnut", 3)),
    B(11, -11, 0, 13, -9, 16, mat("walnut", 3)),
    B(-13, 9, 0, -11, 11, 16, mat("walnut", 3)),
    B(11, 9, 0, 13, 11, 16, mat("walnut", 3)),
    B(-14, -12, 16, 14, 12, 18, mat("walnut", 2), { top: mat("walnut", 1) }),
    // 米色 CRT 显示器
    B(-10, -11, 18, 8, 0, 38, mat("paper", 3), {
      top: mat("paper", 2),
      paint: (face, u, v) => {
        if (face !== "py") {
          return undefined;
        }
        if (u >= 2 && u <= 14 && v >= 5 && v <= 17) {
          if (v % 3 === 1 && u >= 3 && u <= 13 && (u + v) % 4 !== 0) {
            return colorOf(mat("sun", 2));
          }
          return colorOf(mat("screen", 3));
        }
        if (v === 2 && u >= 11 && u <= 13) {
          return colorOf(mat("coral", 2));
        }
        return undefined;
      }
    }),
    // 主机箱和软盘
    B(9, -10, 18, 13, 0, 24, mat("paper", 3), { top: mat("paper", 2) }),
    B(10, 0, 21, 12, 1, 22, mat("night", 3), { top: null }),
    // 键盘
    B(-9, 3, 18, 5, 9, 20, mat("paper", 4), {
      top: mat("paper", 4),
      paint: (face, u, v) => {
        if (face !== "top") {
          return undefined;
        }
        if (v === 0 || v >= 5 || u === 0 || u >= 13) {
          return colorOf(mat("paper", 4));
        }
        return u % 2 === 1 ? colorOf(mat("paper", 1)) : colorOf(mat("paper", 3));
      }
    })
  ]);
}

function drawFloorLamp(c: Canvas): void {
  c.cyl({ cx: 0, cy: 0, r: 7, z0: 0, z1: 2, mat: mat("metal", 4) });
  c.cyl({ cx: 0, cy: 0, r: 1, z0: 2, z1: 50, mat: mat("metal", 3), cap: null });
  c.cyl({ cx: 0, cy: 0, r: 9, z0: 50, z1: 56, mat: mat("sun", 2), cap: null });
  c.cyl({ cx: 0, cy: 0, r: 7, z0: 56, z1: 64, mat: mat("sun", 2), cap: mat("sun", 0) });
}

/** 靠左墙的一字书架：占地 1×3，正面朝 +x。 */
function drawBookshelfWall(c: Canvas): void {
  const X0 = -16;
  const X1 = -2;
  const Y0 = -46;
  const Y1 = 46;
  const H = 64;
  // 每层各自生成一整排书，层与层之间不共用数组。
  const rows = SHELF_FLOORS.map((floor, level) => {
    const row = emptyShelfRow(Y1 - Y0);
    fillShelfRow(row, 2, 30, floor, 100 + level * 17);
    fillShelfRow(row, 32, 61, floor, 300 + level * 29);
    fillShelfRow(row, 63, 90, floor, 500 + level * 41);
    return row;
  });
  c.box(
    B(X0, Y0, 0, X1, Y1, H, mat("walnut", 2), {
      top: mat("walnut", 1),
      ao: 2,
      paint: (face, u, v) => {
        if (face !== "px") {
          return undefined;
        }
        // 层板、顶板、底板、两根中间立板和两侧立板
        if (
          isShelfBoard(v) ||
          u < 2 ||
          u >= 90 ||
          (u >= 30 && u < 32) ||
          (u >= 61 && u < 63)
        ) {
          return colorOf(mat("walnut", 3));
        }
        return shelfColor(rows[shelfLevel(v)]?.[u], v);
      }
    })
  );
  // 柜顶：小盆栽、乌贼玩偶和文件盒
  c.cyl({ cx: -9, cy: -32, r: 4, z0: H, z1: H + 6, mat: mat("clay", 2), cap: mat("umber", 4) });
  c.stampAt(-9, -32, H + 6, [".g...g.", "gGg.gGg", ".gGgGg.", "..gGg..", ".gGGg..", "gGGGg..", ".ggg..."], {
    g: colorOf(mat("leaf", 3)),
    G: colorOf(mat("leaf", 2))
  });
  c.stampAt(-9, 0, H, SQUID_PLUSH, PLUSH_MAP);
  c.box(B(-14, 24, H, -4, 36, H + 9, mat("ink", 3), { top: mat("ink", 2) }));
  c.box(B(-12, 36, H + 3, -6, 37, H + 6, mat("paper", 1), { top: null }));
}

/** 小边几上放着一只马克杯：猫会把它推倒。 */
function drawMugTable(c: Canvas): void {
  c.cyl({ cx: 0, cy: 0, r: 5, z0: 0, z1: 2, mat: mat("metal", 4) });
  c.cyl({ cx: 0, cy: 0, r: 1.5, z0: 2, z1: 10, mat: mat("metal", 3), cap: null });
  c.cyl({ cx: 0, cy: 0, r: 8, z0: 10, z1: 12, mat: mat("birch", 2), cap: mat("birch", 1) });
  mug(c, 1, 1, 12, mat("coral", 2));
}

/** 地上的一摞书。 */
function drawBookStack(c: Canvas): void {
  const books: readonly (readonly [Mat, Mat, number, number])[] = [
    [mat("ink", 3), mat("ink", 2), 0, 0],
    [mat("mustard", 2), mat("mustard", 1), 1, -1],
    [mat("teal", 3), mat("teal", 2), -1, 1],
    [mat("coral", 2), mat("coral", 1), 0, 0]
  ];
  let z = 0;
  for (const [m, top, dx, dy] of books) {
    c.box(
      B(-8 + dx, -6 + dy, z, 8 + dx, 6 + dy, z + 3, m, {
        top,
        paint: (face) => (face === "px" ? colorOf(mat("paper", 2)) : undefined)
      })
    );
    z += 3;
  }
  // 夹在书里的书签
  c.box(B(2, 6, 8, 4, 8, 10, mat("rose", 2), { top: null }));
}

/** 饮水机：纸白机身，上面一只蓝色水桶。 */
function drawWaterCooler(c: Canvas): void {
  c.boxes([
    B(-7, -6, 0, 7, 6, 26, mat("paper", 2), {
      top: mat("paper", 1),
      ao: 2,
      paint: (face, u, v) => {
        if (face !== "py") {
          return undefined;
        }
        if (v >= 5 && v <= 7 && u >= 2 && u <= 11) {
          return colorOf(mat("metal", 3));
        }
        if (v >= 11 && v <= 14 && u >= 3 && u <= 5) {
          return colorOf(mat("coral", 2));
        }
        if (v >= 11 && v <= 14 && u >= 8 && u <= 10) {
          return colorOf(mat("ink", 2));
        }
        if (v >= 18 && v <= 21 && u >= 4 && u <= 9) {
          return colorOf(mat("paper", 4));
        }
        return undefined;
      }
    }),
    B(-3, -3, 26, 3, 3, 29, mat("ink", 3), { top: null })
  ]);
  c.cyl({ cx: 0, cy: 0, r: 6, z0: 29, z1: 45, mat: mat("ink", 1), cap: mat("ink", 0) });
  c.cyl({ cx: 0, cy: 0, r: 6, z0: 35, z1: 37, mat: mat("ink", 2), cap: null });
}

const ALL: readonly (0 | 90 | 180 | 270)[] = [0, 90, 180, 270];

function furniture(
  key: string,
  footprint: readonly [number, number],
  height: number,
  rotations: readonly (0 | 90 | 180 | 270)[],
  draw: (c: Canvas) => void,
  shadow?: SpriteDef["shadow"],
  surface?: number,
  back?: string
): SpriteDef {
  return {
    key,
    kind: "furniture",
    footprint,
    height,
    rotations,
    draw,
    ...(shadow !== undefined ? { shadow } : {}),
    ...(surface !== undefined ? { surface } : {}),
    ...(back ? { back } : {})
  };
}

const DESK_SHADOW: SpriteDef["shadow"] = [{ x0: -31, y0: -13, x1: 31, y1: 13, h: 22 }];

export const FURNITURE_SPRITES: readonly SpriteDef[] = [
  furniture("desk-assistant", [2, 1], 46, ALL, (c) => {
    drawDesk(c, "assistant");
  }, DESK_SHADOW, 20),
  furniture("desk-researcher", [2, 1], 46, ALL, (c) => {
    drawDesk(c, "researcher");
  }, DESK_SHADOW, 20),
  furniture("desk-reviewer", [2, 1], 46, ALL, (c) => {
    drawDesk(c, "reviewer");
  }, DESK_SHADOW, 20),
  furniture("chair-office", [1, 1], 34, ALL, (c) => {
    drawChairBase(c, mat("plum", 3));
  }, undefined, undefined, "chair-office-back"),
  furniture("chair-office-back", [1, 1], 34, ALL, (c) => {
    drawChairBack(c, mat("plum", 3));
  }, false),
  furniture("sofa", [2, 1], 34, ALL, drawSofa, undefined, 14),
  furniture("bookshelf", [1, 3], 80, ALL, drawBookshelfWall, [{ x0: -16, y0: -46, x1: -2, y1: 46, h: 40 }]),
  furniture("bookshelf-tall", [2, 1], 80, ALL, drawBookshelf),
  furniture("table-meeting", [1, 1], 34, [0], drawMeetingTable, false, 22),
  furniture("stool-round", [1, 1], 18, [0], (c) => {
    drawStool(c, mat("mustard", 2));
  }, false),
  furniture("coffee-bar", [1, 1], 44, ALL, drawCoffeeBar),
  furniture("water-cooler", [1, 1], 48, ALL, drawWaterCooler),
  furniture("retro-computer", [1, 1], 40, ALL, drawRetroComputer),
  furniture("lamp", [1, 1], 66, [0], drawFloorLamp, [
    { x0: -7, y0: -7, x1: 7, y1: 7, h: 4 },
    { x0: -8, y0: -8, x1: 8, y1: 8, h: 62 }
  ]),
  furniture("mug", [1, 1], 20, [0], drawMugTable, false, 12),
  furniture("book-stack", [1, 1], 13, [0], drawBookStack, false)
];
