// 三名员工的像素精灵。
//
// 画法：头部和躯干用字符画定义材质，四肢用带明暗的粗线画出。
// 光永远从画面右侧（右墙的窗户）来，所以镜像朝向时只翻转造型，明暗重新按屏幕方向计算。

import { PixelCanvas } from "../canvas";
import { colorOf, mat, type IsoCanvas as Canvas, type Mat } from "../iso";
import { RAMP_INDEX, type RampName } from "../palette";
import type { SheetDef, SheetFrame, SpriteDef } from "../registry";

const OUTLINE = colorOf(mat("night", 4));
const HEAD_X = 8;
const HEAD_Y = 3;
const TORSO_X = 10;
const TORSO_Y = 18;

type View = "front" | "back";
type Dir = "sw" | "se" | "ne" | "nw";

interface Look {
  readonly id: string;
  readonly hairRamp: RampName;
  readonly skin: Mat;
  readonly sleeve: Mat;
  readonly trousers: Mat;
  readonly shoes: Mat;
  readonly sole: Mat;
  readonly headFront: readonly string[];
  readonly headBack: readonly string[];
  readonly torsoFront: readonly string[];
  readonly torsoBack: readonly string[];
  readonly palette: Readonly<Record<string, number>>;
  /** 发髻：[中心 x, 中心 y, 半径 x, 半径 y]，相对头部左上角。 */
  readonly bunFront?: readonly [number, number, number, number];
  readonly bunBack?: readonly [number, number, number, number];
}

function stepOf(index: number): number {
  return (index - 1) % 6;
}

/** 在同一色阶内偏移明暗级，自动夹在 0..5。 */
function shift(index: number, delta: number): number {
  if (index === 0) {
    return 0;
  }
  const step = stepOf(index);
  return index - step + Math.max(0, Math.min(5, step + delta));
}

function isRamp(index: number, ramp: RampName): boolean {
  return index > 0 && Math.floor((index - 1) / 6) === RAMP_INDEX[ramp];
}

function shade(index: number, delta: number): number {
  return shift(index, delta);
}

function rowsOf(...rows: string[]): readonly string[] {
  return rows;
}

// ---- 头部（16×15）----
// 字母：h 头发 s 皮肤 e 眼睛 b 腮红 m 嘴 g 眼镜 p 耳机头梁 P 耳罩 q 耳罩暗部

const HEAD_ASSISTANT_FRONT = rowsOf(
  ".....hhhhhh.....",
  "...hhhhhhhhhh...",
  "..hhhhhhhhhhhh..",
  ".hhhhhhhhhhhhhh.",
  ".hhhhhhhhhhhhhh.",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhhhhhhhhhh",
  ".hhhhssssshhhhh.",
  ".hhhssssssshhhh.",
  ".hhseessseesshh.",
  ".hhseessseesshh.",
  ".hsbbsssssbsshh.",
  "..hsssmmssss....",
  "...sssssssss....",
  "....sssssss....."
);

const HEAD_ASSISTANT_BACK = rowsOf(
  ".....hhhhhh.....",
  "...hhhhhhhhhh...",
  "..hhhhhhhhhhhh..",
  ".hhhhhhhhhhhhhh.",
  ".hhhhhhhhhhhhhh.",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhhhhhhhshh",
  "hhhhhhhhhhhhsshh",
  "hhhhhhhhhhhhhshh",
  ".hhhhhhhhhhhhhh.",
  "..hhhhhhhhhhhh..",
  "...hhhhhhhhhh...",
  "....hhhhhhhh...."
);

const HEAD_RESEARCHER_FRONT = rowsOf(
  "..h..pppppp..h..",
  ".hhhhpppppphhhh.",
  "..phhhhhhhhhhp..",
  ".phhhhhhhhhhhhp.",
  "hhhhhhhhhhhhhhhh",
  "phhhhshhshhshhhp",
  "PphhsssssssshhPP",
  "PphsssssssssshPP",
  "PphsseesseesshPP",
  "PphsseesseesshPP",
  "qpsbbssssssbspqq",
  ".q.sssmmssss.q..",
  "...ssssssssss...",
  "....ssssssss....",
  ".....ssssss....."
);

const HEAD_RESEARCHER_BACK = rowsOf(
  "..h..pppppp..h..",
  ".hhhhpppppphhhh.",
  "..phhhhhhhhhhp..",
  ".phhhhhhhhhhhhp.",
  "hhhhhhhhhhhhhhhh",
  "phhhhhhhhhhhhhhp",
  "PphhhhhhhhhhhhPP",
  "PphhhhhhhhhhhhPP",
  "PphhhhhhhhhhhhPP",
  "PphhhhhhhhhhhhPP",
  "qphhhhhhhhhhpqq.",
  ".q.hhhhhhhhhh.q.",
  "...hhhhhhhhhh...",
  "....hhhhhhhh....",
  ".....hhhhhh....."
);

const HEAD_REVIEWER_FRONT = rowsOf(
  ".....hhhhhh.....",
  "...hhhhhhhhhh...",
  "..hhhhhhhhhhhh..",
  ".hhhhhhhhhhhhhh.",
  ".hhhhhhhhhhhhhh.",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhsshhhhhhh",
  ".hhhssssssshhhh.",
  ".hssgggggggggsh.",
  ".hssgsesgsgsgsh.",
  ".hssgsesgsgsgsh.",
  ".hssgggggggggsh.",
  "..hsbbsmmsbssh..",
  "...sssssssss....",
  "....sssssss....."
);

const HEAD_REVIEWER_BACK = rowsOf(
  ".....hhhhhh.....",
  "...hhhhhhhhhh...",
  "..hhhhhhhhhhhh..",
  ".hhhhhhhhhhhhhh.",
  ".hhhhhhhhhhhhhh.",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhhhhhhhhhh",
  "shhhhhhhhhhhhhhs",
  "sshhhhhhhhhhhhss",
  "shhhhhhhhhhhhhhs",
  ".hhhhhhhhhhhhhh.",
  "..hhhhhhhhhhhh..",
  "...ssssssssss...",
  "....ssssssss...."
);

// ---- 躯干（12×13）----
// 字母：j 主布料 J 深色细节 c 衬衫或抽绳 d 浅色细节 l 徽章或标志

const TORSO_ASSISTANT_FRONT = rowsOf(
  ".jjjccccjjj.",
  "jjjJccccJjjj",
  "jjjjJccJljjj",
  "jjjjJccJjjjj",
  "jjjjjJJjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjdjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj"
);

const TORSO_ASSISTANT_BACK = rowsOf(
  "..jjjjjjjj..",
  ".jjjjjjjjjj.",
  "jjjjjjjjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjJjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj"
);

const TORSO_RESEARCHER_FRONT = rowsOf(
  "..JJJJJJJJ..",
  ".JJjcjjcjjJJ.",
  ".JjjcjjcjjJ.",
  "jjjjcjjcjjjj",
  "jjjjcjjcjjjj",
  "jjjjjjllljjj",
  "jjjjjjllljjj",
  "jjjjjljljljj",
  "jjjJJJJJJjjj",
  "jjJjjjjjjJjj",
  "jjJjjjjjjJjj",
  "jjjjjjjjjjjj",
  "JJJJJJJJJJJJ"
);

const TORSO_RESEARCHER_BACK = rowsOf(
  "..JJJJJJJJ..",
  ".JJjjjjjjJJ.",
  "JJjjjjjjjjJJ",
  "JjjjjJJjjjjJ",
  "JjjjjJJjjjjJ",
  "JJjjjjjjjjJJ",
  ".JJJJJJJJJJ.",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "JJJJJJJJJJJJ"
);

const TORSO_REVIEWER_FRONT = rowsOf(
  "..jjccccjj..",
  ".jjJccccJjj.",
  "jjjjJccJjjjj",
  "jjjjdccdjjjj",
  "jjjjdccdjjjj",
  "jjjjddddjjjj",
  "jjjjjlljjjjj",
  "jjjjjlljjjjj",
  "jjjjjlljjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "cccccccccccc"
);

const TORSO_REVIEWER_BACK = rowsOf(
  "..cccccccc..",
  ".jjjjjjjjjj.",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjddjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "jjjjjjjjjjjj",
  "cccccccccccc"
);

function px(ramp: RampName, step: number): number {
  return colorOf(mat(ramp, step));
}

const LOOKS: readonly Look[] = [
  {
    id: "assistant",
    hairRamp: "umber",
    skin: mat("skin", 1),
    sleeve: mat("ink", 3),
    trousers: mat("ink", 4),
    shoes: mat("night", 3),
    sole: mat("night", 4),
    headFront: HEAD_ASSISTANT_FRONT,
    headBack: HEAD_ASSISTANT_BACK,
    torsoFront: TORSO_ASSISTANT_FRONT,
    torsoBack: TORSO_ASSISTANT_BACK,
    palette: {
      h: px("umber", 2),
      s: px("skin", 1),
      e: px("night", 2),
      b: px("rose", 2),
      m: px("coral", 3),
      j: px("ink", 3),
      J: px("ink", 4),
      c: px("cream", 1),
      d: px("ink", 1),
      l: px("rose", 2)
    },
    bunFront: [15.5, 10, 2.5, 2.5],
    bunBack: [9, 13.5, 3.5, 2.5]
  },
  {
    id: "researcher",
    hairRamp: "night",
    skin: mat("skin", 2),
    sleeve: mat("mustard", 2),
    trousers: mat("denim", 3),
    shoes: mat("paper", 2),
    sole: mat("coral", 2),
    headFront: HEAD_RESEARCHER_FRONT,
    headBack: HEAD_RESEARCHER_BACK,
    torsoFront: TORSO_RESEARCHER_FRONT,
    torsoBack: TORSO_RESEARCHER_BACK,
    palette: {
      h: px("night", 2),
      s: px("skin", 2),
      e: px("night", 1),
      b: px("rose", 3),
      m: px("coral", 4),
      p: px("teal", 2),
      P: px("teal", 1),
      q: px("teal", 3),
      j: px("mustard", 2),
      J: px("mustard", 3),
      c: px("paper", 1),
      l: px("rose", 2)
    }
  },
  {
    id: "reviewer",
    hairRamp: "metal",
    skin: mat("skin", 1),
    sleeve: mat("paper", 1),
    trousers: mat("walnut", 3),
    shoes: mat("night", 3),
    sole: mat("night", 4),
    headFront: HEAD_REVIEWER_FRONT,
    headBack: HEAD_REVIEWER_BACK,
    torsoFront: TORSO_REVIEWER_FRONT,
    torsoBack: TORSO_REVIEWER_BACK,
    palette: {
      h: px("metal", 2),
      s: px("skin", 1),
      e: px("night", 2),
      b: px("rose", 2),
      m: px("coral", 3),
      g: px("walnut", 3),
      j: px("teal", 2),
      J: px("teal", 3),
      c: px("paper", 1),
      d: px("ink", 2),
      l: px("paper", 0)
    }
  }
];

// ---- 姿态 ----
// 坐标是 32×48 画框里的像素：x 以 16 为中轴，y = 47 是地面。
// 手臂：[肘 x, 肘 y, 腕 x, 腕 y]；腿：[膝 x, 膝 y, 踝 x, 踝 y]。

/** 上半身倾斜：[躯干 dx, 躯干 dy, 头部 dx, 头部 dy]，未翻转坐标里的像素。 */
type Lean = readonly [number, number, number, number];

interface Pose {
  /** 上半身下沉（正数）或抬起（负数）的像素数。 */
  readonly bob: number;
  readonly armL: readonly [number, number, number, number];
  readonly armR: readonly [number, number, number, number];
  readonly legL: readonly [number, number, number, number];
  readonly legR: readonly [number, number, number, number];
  /** 背面坐姿时腿被身体和椅子挡住，不画。 */
  readonly legs: boolean;
  /** 抬到头顶的那只手要画在头部之后。 */
  readonly raised: boolean;
  /** 躯干和头相对胯部的倾斜；肩和脖子跟着躯干走。 */
  readonly lean: Lean;
}

/** 不倾斜。 */
const NO_LEAN: Lean = [0, 0, 0, 0];
/** 坐姿工作：躯干和头朝面向方向前倾（未翻转坐标里是右上）。 */
const LEAN_FORWARD: Lean = [1, -1, 2, -2];
/** 等待确认：身体略微后靠，头跟着后移。 */
const LEAN_BACK: Lean = [-1, 0, -2, 0];

const SEATED_FRONT_LEGS: readonly [readonly [number, number, number, number], readonly [number, number, number, number]] = [
  [9, 34, 9, 42],
  [16, 34, 16, 42]
];

function pose(
  bob: number,
  armL: readonly [number, number, number, number],
  armR: readonly [number, number, number, number],
  legL: readonly [number, number, number, number],
  legR: readonly [number, number, number, number],
  raised = false,
  legs = true,
  lean: Lean = NO_LEAN
): Pose {
  return { bob, armL, armR, legL, legR, legs, raised, lean };
}

const FRONT_POSES: Readonly<Record<string, Pose>> = {
  "idle-0": pose(0, [8, 26, 8, 31], [23, 26, 23, 31], [12, 37, 12, 42], [19, 37, 19, 42]),
  "idle-1": pose(1, [8, 26, 8, 31], [23, 26, 23, 31], [12, 37, 12, 42], [19, 37, 19, 42]),
  "walk-0": pose(0, [8, 26, 9, 32], [23, 26, 21, 30], [11, 37, 9, 43], [20, 36, 22, 41]),
  "walk-1": pose(-1, [8, 26, 8, 31], [23, 26, 23, 31], [12, 37, 12, 42], [19, 36, 18, 40]),
  "walk-2": pose(0, [8, 26, 6, 30], [23, 26, 24, 32], [13, 36, 15, 41], [18, 37, 16, 43]),
  "walk-3": pose(-1, [8, 26, 8, 31], [23, 26, 23, 31], [12, 36, 13, 40], [19, 37, 19, 42]),
  "type-0": pose(0, [7, 26, 5, 29], [22, 26, 19, 30], SEATED_FRONT_LEGS[0], SEATED_FRONT_LEGS[1]),
  "type-1": pose(0, [7, 26, 6, 30], [22, 26, 18, 29], SEATED_FRONT_LEGS[0], SEATED_FRONT_LEGS[1]),
  "wait-0": pose(0, [8, 26, 8, 31], [26, 17, 27, 10], SEATED_FRONT_LEGS[0], SEATED_FRONT_LEGS[1], true),
  "wait-1": pose(0, [8, 26, 8, 31], [27, 17, 28, 9], SEATED_FRONT_LEGS[0], SEATED_FRONT_LEGS[1], true),
  "sit-0": pose(0, [8, 26, 7, 30], [23, 26, 21, 30], SEATED_FRONT_LEGS[0], SEATED_FRONT_LEGS[1]),
  "unknown-0": pose(0, [8, 26, 8, 31], [26, 17, 22, 9], [12, 37, 12, 42], [19, 37, 19, 42], true),
  "unknown-1": pose(0, [8, 26, 8, 31], [26, 16, 21, 8], [12, 37, 12, 42], [19, 37, 19, 42], true)
};

const BACK_POSES: Readonly<Record<string, Pose>> = {
  "idle-0": pose(0, [8, 26, 8, 31], [23, 26, 23, 31], [12, 37, 12, 42], [19, 37, 19, 42]),
  "idle-1": pose(1, [8, 26, 8, 31], [23, 26, 23, 31], [12, 37, 12, 42], [19, 37, 19, 42]),
  "walk-0": pose(0, [8, 26, 7, 32], [23, 26, 25, 30], [13, 36, 14, 41], [18, 37, 16, 43]),
  "walk-1": pose(-1, [8, 26, 8, 31], [23, 26, 23, 31], [12, 36, 13, 40], [19, 37, 19, 42]),
  "walk-2": pose(0, [8, 26, 10, 30], [23, 26, 22, 32], [11, 37, 9, 43], [20, 36, 22, 41]),
  "walk-3": pose(-1, [8, 26, 8, 31], [23, 26, 23, 31], [12, 37, 12, 42], [19, 36, 18, 40]),
  // 坐姿工作：身体前倾，前臂伸到桌面，双手落在键盘上；
  // 两帧之间一只手按下、另一只手抬起两像素，交替敲击。
  "type-0": pose(0, [16, 23, 26, 15], [26, 23, 29, 21], [12, 37, 12, 42], [19, 37, 19, 42], false, false, LEAN_FORWARD),
  "type-1": pose(0, [16, 23, 26, 17], [26, 23, 29, 19], [12, 37, 12, 42], [19, 37, 19, 42], false, false, LEAN_FORWARD),
  // 等待确认：暂停打字，一只手停在键盘上，另一只手举起来。
  "wait-0": pose(0, [15, 24, 25, 19], [26, 16, 27, 10], [12, 37, 12, 42], [19, 37, 19, 42], true, false, LEAN_BACK),
  "wait-1": pose(0, [15, 24, 25, 19], [27, 16, 28, 9], [12, 37, 12, 42], [19, 37, 19, 42], true, false, LEAN_BACK),
  // 坐在椅子上但没在打字：双手搭在键盘上不动。
  "sit-0": pose(0, [16, 23, 26, 17], [26, 23, 29, 21], [12, 37, 12, 42], [19, 37, 19, 42], false, false, LEAN_FORWARD),
  "unknown-0": pose(0, [8, 26, 8, 31], [26, 17, 22, 9], [12, 37, 12, 42], [19, 37, 19, 42], true),
  "unknown-1": pose(0, [8, 26, 8, 31], [26, 16, 21, 8], [12, 37, 12, 42], [19, 37, 19, 42], true)
};

/** 员工精灵的画框与锚点：32×48，锚点在底边中点。 */
export const PEOPLE_FRAME = { width: 32, height: 48, anchorX: 16, anchorY: 48 } as const;

/** 手掌连同袖口在手腕周围占的范围（画框像素）：左右各 1、向上 1、向下 2。 */
export const HAND_REACH = { left: 1, right: 1, up: 1, down: 2 } as const;

/**
 * 背面坐姿（工作、等待、落座）各帧的手腕位置 [x, y]（未翻转坐标）。
 * 场景测试用它核对猫趴键盘时不会挡住员工的手。
 */
export const BACK_SEATED_WRISTS: readonly (readonly [number, number])[] = Object.entries(BACK_POSES)
  .filter(([name]) => name.startsWith("type") || name.startsWith("wait") || name.startsWith("sit"))
  .flatMap(([, item]) => [
    [item.armL[2], item.armL[3]] as const,
    [item.armR[2], item.armR[3]] as const
  ]);

const FRAME_MS: Readonly<Record<string, number>> = {
  idle: 760,
  walk: 130,
  type: 240,
  wait: 520,
  sit: 1000,
  unknown: 520
};

/** 粗线：沿线段盖 w×w 的方块，列偏移决定明暗（左侧暗、右侧亮）。 */
function limb(
  c: Canvas,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  w: number,
  cols: readonly number[]
): void {
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  const left = Math.floor((w - 1) / 2);
  for (;;) {
    for (let i = 0; i < w; i += 1) {
      const color = cols[i] ?? cols[0] ?? 0;
      for (let j = 0; j < w; j += 1) {
        c.set(x - left + i, y - left + j, color);
      }
    }
    if (x === x1 && y === y1) {
      break;
    }
    const doubled = 2 * error;
    if (doubled >= dy) {
      error += dy;
      x += sx;
    }
    if (doubled <= dx) {
      error += dx;
      y += sy;
    }
  }
}

function shaded(m: Mat): readonly number[] {
  const base = colorOf(m);
  return [shade(base, 1), base, base, shade(base, -1)];
}

function shaded3(m: Mat): readonly number[] {
  const base = colorOf(m);
  return [shade(base, 1), base, shade(base, -1)];
}

/** 头部：盖章、发饰，然后按屏幕方向上明暗。 */
function renderHead(look: Look, view: View, flip: boolean): PixelCanvas {
  const head = new PixelCanvas(22, 19);
  const hair = look.palette.h ?? 0;
  const mx = (x: number): number => (flip ? 21 - x : x);
  if (view === "front" && look.bunFront) {
    const [bx, by, rx, ry] = look.bunFront;
    head.ellipse(mx(bx + 1), by + 1, rx, ry, hair);
  }
  head.stamp(1, 1, view === "front" ? look.headFront : look.headBack, look.palette, flip);
  if (view === "back" && look.bunBack) {
    const [bx, by, rx, ry] = look.bunBack;
    head.ellipse(mx(bx + 1), by + 1, rx, ry, shade(hair, 1));
    head.ellipse(mx(bx + 1), by + 1, rx - 1, ry - 1, hair);
  }
  for (let y = 0; y < head.height; y += 1) {
    let xmin = -1;
    let xmax = -1;
    for (let x = 0; x < head.width; x += 1) {
      if (head.get(x, y) > 0) {
        if (xmin < 0) {
          xmin = x;
        }
        xmax = x;
      }
    }
    if (xmin < 0) {
      continue;
    }
    for (const x of [xmin, xmin + 1]) {
      const value = head.get(x, y);
      if (isRamp(value, look.hairRamp)) {
        head.set(x, y, shade(value, 1));
      }
    }
    const right = head.get(xmax, y);
    if (isRamp(right, look.hairRamp) || isRamp(right, "skin")) {
      head.set(xmax, y, shade(right, -1));
    }
  }
  // 发丝高光：靠上的两行、偏右的位置，隔一个像素点亮
  for (let y = 2; y <= 3; y += 1) {
    for (let x = 10; x < 20; x += 1) {
      const value = head.get(x, y);
      if (isRamp(value, look.hairRamp) && (x + y) % 2 === 0) {
        head.set(x, y, shade(value, -1));
      }
    }
  }
  // 刘海在额头上投下的一像素阴影
  for (let y = 1; y < head.height; y += 1) {
    for (let x = 0; x < head.width; x += 1) {
      const value = head.get(x, y);
      if (isRamp(value, "skin") && isRamp(head.get(x, y - 1), look.hairRamp)) {
        head.set(x, y, shade(value, 1));
      }
    }
  }
  return head;
}

function drawTorso(
  c: Canvas,
  look: Look,
  view: View,
  flip: boolean,
  bob: number,
  dx = 0,
  dy = 0
): void {
  const rows = view === "front" ? look.torsoFront : look.torsoBack;
  const x0 = TORSO_X + dx;
  const y0 = TORSO_Y + bob + dy;
  c.stamp(x0, y0, rows, look.palette, flip);
  for (let v = 0; v < rows.length; v += 1) {
    for (let u = 0; u < 12; u += 1) {
      const value = c.get(x0 + u, y0 + v);
      if (value === 0) {
        continue;
      }
      if (u === 0 || v === rows.length - 1) {
        c.set(x0 + u, y0 + v, shade(value, 1));
      } else if (u === 11) {
        c.set(x0 + u, y0 + v, shade(value, -1));
      }
    }
  }
}

function drawShoe(
  c: Canvas,
  look: Look,
  view: View,
  flip: boolean,
  ax: number,
  ay: number
): void {
  const shoe = colorOf(look.shoes);
  const sole = colorOf(look.sole);
  const toe = flip ? 1 : -1;
  // 正面：脚尖朝镜头一侧（左下或右下）；背面：脚尖在远端，只露出一点。
  const near = flip ? 1 : 0;
  c.rect(ax - 2 + near, ay + 2, 4, 2, shoe);
  c.rect(ax - 2 + near + (toe < 0 ? -1 : 0), ay + 3, 5, 1, shoe);
  if (view === "front") {
    c.rect(ax - 2 + near + (toe < 0 ? -1 : 0), ay + 2, 1, 1, shade(shoe, -1));
  }
  c.rect(ax - 2 + near + (toe < 0 ? -1 : 0), ay + 4, 5, 1, sole);
}

function drawPerson(c: Canvas, look: Look, view: View, dir: Dir, p: Pose): void {
  const flip = dir === "se" || dir === "nw";
  const fx = (x: number): number => (flip ? 31 - x : x);
  const skin = colorOf(look.skin);
  const hand = [shade(skin, 1), skin, shade(skin, -1)];
  const sleeve = shaded3(look.sleeve);
  const trouser = shaded(look.trousers);
  const bob = p.bob;
  const lean = p.lean;
  const torsoDx = flip ? -lean[0] : lean[0];
  const torsoDy = lean[1];
  const headDx = flip ? -lean[2] : lean[2];
  const headDy = lean[3];
  const shoulderY = 20 + bob + torsoDy;

  const drawArm = (arm: readonly [number, number, number, number], shoulderX: number): void => {
    const [ex, ey, wx, wy] = arm;
    limb(c, fx(shoulderX + lean[0]), shoulderY, fx(ex), ey + bob, 3, sleeve);
    limb(c, fx(ex), ey + bob, fx(wx), wy + bob, 3, sleeve);
    for (let i = 0; i < 3; i += 1) {
      c.rect(fx(wx) - 1 + i, wy + bob, 1, 3, hand[i] ?? skin);
    }
    if (p.raised && wy < 14) {
      c.rect(fx(wx) - 1, wy + bob - 2, 3, 2, skin);
      c.set(fx(wx) - 1, wy + bob - 2, shade(skin, -1));
    }
  };

  const drawLeg = (leg: readonly [number, number, number, number], hipX: number): void => {
    const [kx, ky, ax, ay] = leg;
    limb(c, fx(hipX), 31 + bob, fx(kx), ky, 4, trouser);
    limb(c, fx(kx), ky, fx(ax), ay, 4, trouser);
    drawShoe(c, look, view, flip, fx(ax), ay);
  };

  // 远侧的手臂先画，身体盖住它的内侧一列。
  const farIsLeft = !flip;
  if (farIsLeft) {
    drawArm(p.armL, 9);
  } else {
    drawArm(p.armR, 22);
  }
  if (p.legs) {
    drawLeg(p.legL, 12);
    drawLeg(p.legR, 19);
  }
  // 脖子
  c.rect(14 + torsoDx, 16 + bob + torsoDy, 4, 3, shade(skin, 1));
  c.rect(17 + torsoDx, 16 + bob + torsoDy, 1, 3, skin);
  drawTorso(c, look, view, flip, bob, torsoDx, torsoDy);
  c.blit(renderHead(look, view, flip), HEAD_X - 1 + headDx, HEAD_Y - 1 + bob + headDy);
  // 近侧的手臂画在身体和头部之上。
  if (farIsLeft) {
    drawArm(p.armR, 22);
  } else {
    drawArm(p.armL, 9);
  }
  c.outline(OUTLINE);
}

function personSheet(look: Look): SheetDef {
  const frames: SheetFrame[] = [];
  const dirs: readonly Dir[] = ["sw", "se", "ne", "nw"];
  for (const dir of dirs) {
    const view: View = dir === "sw" || dir === "se" ? "front" : "back";
    const poses = view === "front" ? FRONT_POSES : BACK_POSES;
    for (const name of Object.keys(poses)) {
      const p = poses[name];
      if (!p) {
        continue;
      }
      const kind = name.split("-")[0] ?? "idle";
      frames.push({
        name: name + "-" + dir,
        ms: FRAME_MS[kind] ?? 500,
        draw: (c) => {
          drawPerson(c, look, view, dir, p);
        }
      });
    }
  }
  return {
    key: "employee-" + look.id,
    frameWidth: PEOPLE_FRAME.width,
    frameHeight: PEOPLE_FRAME.height,
    frames
  };
}

function portrait(look: Look): SpriteDef {
  return {
    key: "portrait-" + look.id,
    kind: "portrait",
    size: [24, 24],
    draw: (c) => {
      c.blit(renderHead(look, "front", false), 2, 0);
      const skin = colorOf(look.skin);
      c.rect(10, 15, 4, 2, shade(skin, 1));
      c.stamp(6, 16, look.torsoFront.slice(0, 7), look.palette);
      c.outline(OUTLINE);
    }
  };
}

export const PEOPLE_SHEETS: readonly SheetDef[] = LOOKS.map(personSheet);
export const PEOPLE_SPRITES: readonly SpriteDef[] = LOOKS.map(portrait);
