// 研究院的猫：大宝。
// 英短蓝猫：通体蓝灰短毛，圆头小耳，体侧有淡淡的虎斑纹，尾巴带深色环纹、尾尖偏深，
// 腹部和爪趾略浅，琥珀色的眼睛。照片里没有项圈和牌子，所以不画配饰。
//
// 画法与人物一致：头和身体用字符画定义，四肢和尾巴用粗线，
// 明暗按屏幕方向计算，所以镜像朝向时只翻转造型，光仍然从右侧来。
// 帧名：<姿态>-<变体>-<方向>；睡觉和趴键盘没有方向。
//
// 小样阶段：只精修了面向镜头站立、背向镜头站立和趴键盘三个姿态；
// 其余姿态沿用同一套配色和部件，等院长确认造型后再铺开整套动作。

import { LOAF_BODY, LOAF_HEAD, LOAF_TAIL } from "../../catLoaf";
import { PixelCanvas } from "../canvas";
import { IsoCanvas, colorOf, mat } from "../iso";
import type { SheetDef, SheetFrame, SpriteDef } from "../registry";

const OUTLINE = colorOf(mat("night", 4));
/** 主体蓝灰。 */
const FUR = colorOf(mat("metal", 3));
/** 腹部和爪趾略浅。 */
const FUR_LIGHT = colorOf(mat("metal", 2));
/** 体侧虎斑、尾巴环纹、远侧的腿。 */
const FUR_DARK = colorOf(mat("metal", 4));
/** 尾尖和耳内。 */
const FUR_DEEP = colorOf(mat("metal", 5));
/** 耳朵偏深。 */
const EAR = colorOf(mat("metal", 4));
const EAR_INNER = colorOf(mat("metal", 5));
/** 琥珀色的眼睛。 */
const EYE = colorOf(mat("sun", 2));
/** 深灰鼻头。 */
const NOSE = colorOf(mat("metal", 5));

const MAP: Readonly<Record<string, number>> = {
  o: FUR,
  O: FUR_DARK,
  L: FUR_LIGHT,
  d: EAR,
  D: EAR_INNER,
  e: EYE,
  n: NOSE
};

type Dir = "sw" | "se" | "ne" | "nw";
type Point = readonly [number, number];

// ---- 字符画 ----
// o 蓝灰毛 O 深色纹（虎斑、环纹） L 浅色（腹部、爪趾） d 耳朵 D 耳内、尾尖 e 眼睛 n 鼻子

/** 正面：脸朝镜头。圆头、小圆耳、脸颊饱满。 */
const HEAD_NEAR: readonly string[] = [
  ".dd.....dd.",
  ".dDd...dDd.",
  "..ooooooo..",
  ".ooooooooo.",
  "ooooooooooo",
  "ooeeoooeeoo",
  "ooeeoooeeoo",
  "ooooonnoooo",
  "ooooooooooo",
  ".ooooooooo."
];

/** 背面：后脑勺。 */
const HEAD_FAR: readonly string[] = [
  ".dd.....dd.",
  ".dDd...dDd.",
  "..ooooooo..",
  ".ooooooooo.",
  "ooooooooooo",
  "ooooooooooo",
  "ooooooooooo",
  "ooooooooooo",
  "ooooooooooo",
  ".ooooooooo."
];

/** 低头吃东西：脸贴着地面。 */
const HEAD_DOWN: readonly string[] = [
  ".dd.....dd.",
  ".dDd...dDd.",
  "..ooooooo..",
  ".ooooooooo.",
  "ooooooooooo",
  "ooeoooooeoo",
  "ooooonnoooo",
  ".ooooooooo.",
  "..ooooooo.."
];

/** 低头吃东西、背对镜头：只看到后脑勺贴向地面。 */
const HEAD_DOWN_FAR: readonly string[] = HEAD_FAR.slice(0, 9);

/** 站立的身体，头在左、尾巴在右。背线圆，肚子下垂，腹部略浅，体侧三道淡淡的虎斑。 */
const TORSO: readonly string[] = [
  "...oooooooooo...",
  "..oooooooooooo..",
  ".oooooooooooooo.",
  "oooooooooooooooo",
  "oooooOooOooOoooo",
  "oooooOooOooOoooo",
  "oooooooooooooooo",
  "oooooooooooooooo",
  "ooooLLLLLLLLLLooo",
  ".oooLLLLLLLLLLoo.",
  "..ooLLLLLLLLLLoo.."
];

/** 坐姿正面：腹部中间略浅。 */
const SIT_FRONT: readonly string[] = [
  "....ooooooo....",
  "...ooooooooo...",
  "..ooooooooooo..",
  "..ooooooooooo..",
  ".ooooooooooooo.",
  ".ooooooooooooo.",
  "ooooooooooooooo",
  "ooooooLLLoooooo",
  "ooooooLLLoooooo",
  "ooooooLLLoooooo",
  "oooooLLLLLooooo",
  "oooooLLLLLooooo"
];

/** 坐姿背面：背上淡淡的虎斑。 */
const SIT_BACK: readonly string[] = [
  "....ooooooo....",
  "...ooooooooo...",
  "..ooooooooooo..",
  "..ooooooooooo..",
  ".ooOoooooooOoo.",
  ".ooooooooooooo.",
  "ooOoooooooooOoo",
  "ooooooooooooooo",
  "ooOoooooooooOoo",
  "ooooooooooooooo",
  "ooooooooooooooo",
  "ooooooooooooooo"
];

/** 趴着睡觉：头枕在左边，眯着眼。 */
const SLEEP: readonly string[] = [
  "......DD...DD.........",
  ".....dDd.dDd..........",
  "....oooooooooooo......",
  "..oooooooooooooooooo..",
  ".oooooooooooooooooooo.",
  "oooooooooooooooooooooo",
  "oooOOooOOooooooooooooo",
  "oooooooooooooooooooooo",
  ".ooooonnnooooooooooooo",
  "..ooooooooooooooooooo."
];

/** 趴键盘：身体摊成一条圆面包。 */
const LOAF: readonly string[] = [
  "....ooooooooo....",
  "..ooooooooooooo..",
  ".ooooooooooooooo.",
  "ooooooooOooOooOoo",
  "ooooooooOooOooOoo",
  "ooooooooooooooooo",
  "ooLLLLLLLLLLLLLoo",
  ".oLLLLLLLLLLLLLo."
];

// ---- 明暗 ----

/** 只有主体毛色参与明暗：深色花纹（虎斑、环纹、耳朵、尾尖）保持原色，花纹才清晰。 */
function isFur(index: number): boolean {
  return index === FUR || index === FUR_LIGHT;
}

/** 在同一色阶内偏移明暗级，自动夹在 0..5。 */
function shift(index: number, delta: number): number {
  if (index === 0) {
    return 0;
  }
  const step = (index - 1) % 6;
  return index - step + Math.max(0, Math.min(5, step + delta));
}

/** 按屏幕方向上明暗：每段连续像素的左端压暗、右端提亮，每列顶端提亮。 */
function rimShade(c: PixelCanvas): void {
  for (let y = 0; y < c.height; y += 1) {
    let x = 0;
    while (x < c.width) {
      if (c.get(x, y) === 0) {
        x += 1;
        continue;
      }
      let end = x;
      while (end + 1 < c.width && c.get(end + 1, y) > 0) {
        end += 1;
      }
      if (end > x) {
        const left = c.get(x, y);
        const right = c.get(end, y);
        if (isFur(left)) {
          c.set(x, y, shift(left, 1));
        }
        if (isFur(right)) {
          c.set(end, y, shift(right, -1));
        }
      }
      x = end + 1;
    }
  }
  for (let x = 0; x < c.width; x += 1) {
    for (let y = 0; y < c.height; y += 1) {
      const value = c.get(x, y);
      if (value === 0) {
        continue;
      }
      // 顶端提亮只做一次：右端已经提亮过的像素不再提亮，免得深色花纹旁边出现过亮的点。
      if (value === FUR && c.get(x, y + 2) > 0) {
        c.set(x, y, FUR_LIGHT);
      }
      break;
    }
  }
}

// ---- 部件 ----

/** 沿折线取整数点，用来画连续的尾巴。 */
function path(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const from = points[i] ?? [0, 0];
    const to = points[i + 1] ?? [0, 0];
    const steps = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
    for (let s = 0; s < steps; s += 1) {
      out.push([
        Math.round(from[0] + ((to[0] - from[0]) * s) / steps),
        Math.round(from[1] + ((to[1] - from[1]) * s) / steps)
      ]);
    }
  }
  const last = points[points.length - 1] ?? [0, 0];
  out.push([last[0], last[1]]);
  return out;
}

/**
 * 尾巴：粗线，尾尖偏深，往下每隔两格一道深色环纹。
 * 粗线沿折线一格一格叠上去，每一格只露出一行，所以环纹按离尾尖的格数算；
 * 很短的尾巴（趴键盘）只在尾尖下面留一道环纹。
 */
function tail(c: PixelCanvas, points: readonly Point[], thick: number): void {
  const last = points.length - 1;
  points.forEach(([x, y], index) => {
    const fromTip = last - index;
    const ring =
      points.length <= 4 ? fromTip === 1 : fromTip >= 3 && Math.floor((fromTip - 1) / 2) % 2 === 1;
    const color = fromTip === 0 ? FUR_DEEP : ring ? FUR_DARK : FUR;
    c.rect(x, y, thick, thick, color);
  });
}

/** 腿：近侧三像素宽、远侧两像素宽，从身体下沿伸到地面，脚趾略浅。dx 是脚的前后偏移。 */
function leg(c: PixelCanvas, x: number, top: number, dx: number, far: boolean): void {
  const bottom = far ? 29 : 30;
  const width = far ? 2 : 3;
  const base = far ? FUR_DARK : FUR;
  const paw = far ? FUR : FUR_LIGHT;
  for (let y = top; y <= bottom; y += 1) {
    const t = (y - top) / Math.max(1, bottom - top);
    c.rect(x + Math.round(dx * t), y, width, 1, y === bottom ? paw : base);
  }
}

/** 闭眼：把两只眼睛换成两道深色的横线。 */
function closeEyes(c: PixelCanvas, hx: number, hy: number): void {
  for (const ex of [2, 7]) {
    c.set(hx + ex, hy + 5, FUR);
    c.set(hx + ex + 1, hy + 5, FUR);
    c.set(hx + ex, hy + 6, FUR_DARK);
    c.set(hx + ex + 1, hy + 6, FUR_DARK);
  }
}

// ---- 姿态 ----

interface StandOptions {
  /** 背对镜头：看不到脸，尾巴在近侧。 */
  readonly away: boolean;
  readonly bob: number;
  /** 近前、远前、近后、远后四条腿的前后偏移。 */
  readonly legs: readonly [number, number, number, number];
  readonly head: "near" | "far" | "down" | "down-far";
  /** 抬起近侧前爪（推东西）。 */
  readonly paw?: readonly [number, number];
}

function drawStand(c: PixelCanvas, o: StandOptions): void {
  const down = o.head === "down" || o.head === "down-far";
  const torsoY = (down ? 19 : 17) + o.bob;
  const legTop = torsoY + 10;
  const tailPoints = path([
    [25, torsoY + 5],
    [27, torsoY + 3],
    [28, torsoY - 1],
    [27, torsoY - 4]
  ]);
  leg(c, 15, legTop, o.legs[1], true);
  leg(c, 24, legTop, o.legs[3], true);
  if (!o.away) {
    tail(c, tailPoints, 3);
  }
  c.stamp(10, torsoY, TORSO, MAP);
  if (o.away) {
    tail(c, tailPoints, 3);
  }
  if (o.paw) {
    const [px, py] = o.paw;
    for (let i = 0; i <= 4; i += 1) {
      c.rect(12 - i, 26 - Math.round(((26 - py) * i) / 4), 3, 3, FUR);
    }
    c.rect(px, py, 3, 3, FUR_LIGHT);
  } else {
    leg(c, 11, legTop, o.legs[0], false);
  }
  leg(c, 20, legTop, o.legs[2], false);
  const head =
    o.head === "near"
      ? HEAD_NEAR
      : o.head === "far"
        ? HEAD_FAR
        : o.head === "down"
          ? HEAD_DOWN
          : HEAD_DOWN_FAR;
  const hx = o.away ? 2 : 1;
  const hy = down ? 21 : (o.away ? 13 : 14) + o.bob;
  c.stamp(hx, hy, head, MAP);
}

function drawSit(c: PixelCanvas, away: boolean, variant: number, eyesClosed: boolean): void {
  c.stamp(8, 19, away ? SIT_BACK : SIT_FRONT, MAP);
  if (away) {
    tail(
      c,
      path(
        variant === 0
          ? [[20, 28], [15, 28], [11, 28], [9, 26]]
          : [[20, 28], [16, 28], [12, 28], [9, 27]]
      ),
      3
    );
  } else {
    tail(
      c,
      path(
        variant === 0
          ? [[21, 28], [25, 28], [26, 26], [25, 24]]
          : [[21, 28], [25, 28], [27, 26], [27, 24]]
      ),
      3
    );
    // 前爪
    c.rect(11, 29, 3, 2, FUR_LIGHT);
    c.rect(17, 29, 3, 2, FUR_LIGHT);
  }
  const hy = variant === 1 && !away ? 9 : 10;
  c.stamp(10, hy, away ? HEAD_FAR : HEAD_NEAR, MAP);
  if (eyesClosed && !away) {
    closeEyes(c, 10, hy);
  }
}

function drawSleep(c: PixelCanvas, breath: boolean): void {
  const top = breath ? 20 : 21;
  c.stamp(5, top, SLEEP, MAP);
  if (breath) {
    // 吸气时背拱高一像素，底边仍然贴地。
    const last = SLEEP[SLEEP.length - 1] ?? "";
    c.stamp(5, 30, [last], MAP);
  }
  tail(c, path([[25, 27], [25, 28], [22, 28], [17, 28]]), 3);
}

function drawLoaf(c: PixelCanvas, sleepy: boolean): void {
  // 版面来自 scene/catLoaf.ts：场景测试按同一份版面核对猫与键盘的遮挡关系。
  c.stamp(LOAF_BODY.x, LOAF_BODY.y, LOAF, MAP);
  tail(
    c,
    path([
      [LOAF_TAIL.x, LOAF_TAIL.y + 2],
      [LOAF_TAIL.x + 1, LOAF_TAIL.y + 1],
      [LOAF_TAIL.x + 1, LOAF_TAIL.y]
    ]),
    3
  );
  c.stamp(LOAF_HEAD.x, LOAF_HEAD.y, HEAD_NEAR, MAP);
  if (sleepy) {
    closeEyes(c, LOAF_HEAD.x, LOAF_HEAD.y);
  }
}

// ---- 精灵表 ----

function mirror(source: PixelCanvas): PixelCanvas {
  const out = new PixelCanvas(source.width, source.height);
  out.blit(source, 0, 0, true);
  return out;
}

function frame(
  name: string,
  ms: number,
  dir: Dir | null,
  draw: (c: PixelCanvas, away: boolean) => void
): SheetFrame {
  return {
    name,
    ms,
    draw: (cell) => {
      const temp = new PixelCanvas(32, 32);
      draw(temp, dir === "ne" || dir === "nw");
      const out = dir === "se" || dir === "ne" ? mirror(temp) : temp;
      rimShade(out);
      out.outline(OUTLINE);
      cell.blit(out, 0, 0);
    }
  };
}

const DIRS: readonly Dir[] = ["sw", "se", "ne", "nw"];

const WALK_LEGS: readonly (readonly [number, number, number, number])[] = [
  [-2, 2, 2, -2],
  [0, 0, 0, 0],
  [2, -2, -2, 2],
  [0, 0, 0, 0]
];
const WALK_BOB: readonly number[] = [0, -1, 0, -1];

function catFrames(): SheetFrame[] {
  const frames: SheetFrame[] = [];
  for (const dir of DIRS) {
    for (let i = 0; i < 4; i += 1) {
      const legs: readonly [number, number, number, number] = WALK_LEGS[i] ?? [-2, 2, 2, -2];
      const bob = WALK_BOB[i] ?? 0;
      frames.push(
        frame(`walk-${i}-${dir}`, 130, dir, (c, away) => {
          drawStand(c, { away, bob, legs, head: away ? "far" : "near" });
        })
      );
    }
    frames.push(
      frame(`stand-0-${dir}`, 1000, dir, (c, away) => {
        drawStand(c, { away, bob: 0, legs: [0, 0, 0, 0], head: away ? "far" : "near" });
      })
    );
    for (let i = 0; i < 2; i += 1) {
      frames.push(
        frame(`sit-${i}-${dir}`, 900, dir, (c, away) => {
          drawSit(c, away, i, false);
        })
      );
      frames.push(
        frame(`watch-${i}-${dir}`, 520, dir, (c, away) => {
          drawSit(c, away, i, false);
        })
      );
      frames.push(
        frame(`ignore-${i}-${dir}`, 700, dir, (c, away) => {
          drawSit(c, away, i, false);
        })
      );
      frames.push(
        frame(`knock-${i}-${dir}`, 170, dir, (c, away) => {
          drawStand(c, {
            away,
            bob: 0,
            legs: [0, 0, 0, 0],
            head: away ? "far" : "near",
            paw: i === 0 ? [6, 21] : [7, 23]
          });
        })
      );
    }
    for (let i = 0; i < 2; i += 1) {
      frames.push(
        frame(`eat-${i}-${dir}`, 380, dir, (c, away) => {
          drawStand(c, { away, bob: 0, legs: [0, 0, 0, 0], head: away ? "down-far" : "down" });
          if (i === 1) {
            c.set(6, 29, FUR_LIGHT);
          }
        })
      );
    }
  }
  frames.push(
    frame("sleep-0", 1100, null, (c) => {
      drawSleep(c, false);
    })
  );
  frames.push(
    frame("sleep-1", 1100, null, (c) => {
      drawSleep(c, true);
    })
  );
  frames.push(
    frame("keyboard-0", 900, null, (c) => {
      drawLoaf(c, false);
    })
  );
  frames.push(
    frame("keyboard-1", 900, null, (c) => {
      drawLoaf(c, true);
    })
  );
  return frames;
}

export const CAT_SHEETS: readonly SheetDef[] = [
  { key: "cat", frameWidth: 32, frameHeight: 32, frames: catFrames() }
];

// ---- 角色脚下的影子 ----

function shadowEllipse(c: PixelCanvas, cx: number, cy: number, rx: number, ry: number): void {
  for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y += 1) {
    for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x += 1) {
      const nx = (x + 0.5 - cx) / rx;
      const ny = (y + 0.5 - cy) / ry;
      const inner = nx * nx + ny * ny;
      if (inner <= 0.72) {
        c.set(x, y, 1);
      } else if (inner <= 1) {
        c.set(x, y, 2);
      }
    }
  }
}

export const CAT_SPRITES: readonly SpriteDef[] = [
  {
    // 人的脚下阴影：光从右墙来，所以略偏向左下。
    key: "shadow-actor",
    kind: "fx",
    canvas: () => new IsoCanvas(40, 20, 20, 10, 0),
    tint: { rgb: [40, 26, 48], alpha: 78 },
    draw: (c) => {
      shadowEllipse(c, 18, 11, 11, 5.5);
    }
  },
  {
    key: "shadow-cat",
    kind: "fx",
    canvas: () => new IsoCanvas(28, 14, 14, 7, 0),
    tint: { rgb: [40, 26, 48], alpha: 78 },
    draw: (c) => {
      shadowEllipse(c, 13, 8, 9, 4.5);
    }
  }
];
