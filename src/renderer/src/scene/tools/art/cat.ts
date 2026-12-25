// 研究院的猫：橘白虎斑，戴一条青色项圈和金色小牌。
//
// 画法与人物一致：头和身体用字符画定义，四肢和尾巴用粗线，
// 明暗按屏幕方向计算，所以镜像朝向时只翻转造型，光仍然从右侧来。
// 帧名：<姿态>-<变体>-<方向>；睡觉和趴键盘没有方向。

import { LOAF_BODY, LOAF_HEAD, LOAF_TAIL } from "../../catLoaf";
import { PixelCanvas } from "../canvas";
import { IsoCanvas, colorOf, mat } from "../iso";
import { RAMP_INDEX, type RampName } from "../palette";
import type { SheetDef, SheetFrame, SpriteDef } from "../registry";

const OUTLINE = colorOf(mat("night", 4));
const FUR = colorOf(mat("orange", 2));
const FUR_DARK = colorOf(mat("orange", 3));
const WHITE = colorOf(mat("cream", 0));
const WHITE_SHADE = colorOf(mat("cream", 1));
const EYE = colorOf(mat("night", 2));
const NOSE = colorOf(mat("rose", 2));
const EAR = colorOf(mat("rose", 1));
const COLLAR = colorOf(mat("teal", 2));
const TAG = colorOf(mat("sun", 2));

const MAP: Readonly<Record<string, number>> = {
  o: FUR,
  O: FUR_DARK,
  w: WHITE,
  W: WHITE_SHADE,
  e: EYE,
  n: NOSE,
  p: EAR,
  t: COLLAR,
  y: TAG
};

type Dir = "sw" | "se" | "ne" | "nw";
type Point = readonly [number, number];

// ---- 字符画 ----
// o 橘毛 O 虎斑条纹 w 白毛 W 白毛暗部 e 眼睛 n 鼻子 p 耳内 t 项圈 y 小牌

/** 正面：脸朝镜头。 */
const HEAD_NEAR: readonly string[] = [
  "..o.....o..",
  ".opo...opo.",
  ".ooo...ooo.",
  ".ooOoooOoo.",
  "oooOoooOooo",
  "ooeowwwoeoo",
  "ooeowwwoeoo",
  "ooowwnnwwoo",
  ".oowwwwwwo.",
  "..oowwwoo.."
];

/** 背面：后脑勺。 */
const HEAD_FAR: readonly string[] = [
  "..o.....o..",
  ".opo...opo.",
  ".ooo...ooo.",
  ".ooooooooo.",
  "oooOoooOooo",
  "ooOoooooOoo",
  "ooooooooooo",
  "ooOoooooOoo",
  ".ooooooooo.",
  "..ooooooo.."
];

/** 低头吃东西：脸贴着地面。 */
const HEAD_DOWN: readonly string[] = [
  "..o.....o..",
  ".opo...opo.",
  ".ooo...ooo.",
  ".ooooooooo.",
  "oooOoooOooo",
  "ooeowwwoeoo",
  "ooowwnnwwoo",
  ".oowwwwwwo.",
  "..owwwwwwo."
];

/** 低头吃东西、背对镜头：只看到后脑勺贴向地面。 */
const HEAD_DOWN_FAR: readonly string[] = HEAD_FAR.slice(0, 9);

/** 站立的身体，头在左、尾巴在右。 */
const TORSO: readonly string[] = [
  "..oooooooooo..",
  ".ooOooooOoooo.",
  "oooOooooOooooo",
  "oooOooooOooOoo",
  "oooooooooooooo",
  "oowwwwwwwwoooo",
  ".owwwwwwwwooo."
];

/** 坐姿正面：白胸口。 */
const SIT_FRONT: readonly string[] = [
  "....ooooo....",
  "...ooooooo...",
  "..ooooooooo..",
  "..oOoooooOo..",
  ".ooooooooooo.",
  ".ooooooooooo.",
  "ooooooooooooo",
  "ooooowwwooooo",
  "ooooowwwooooo",
  "ooooowwwooooo",
  "ooowwwwwwwwoo",
  "ooowwwwwwwwoo"
];

/** 坐姿背面：背上的条纹。 */
const SIT_BACK: readonly string[] = [
  "....ooooo....",
  "...ooooooo...",
  "..ooooooooo..",
  "..oOoooooOo..",
  ".ooOoooooOoo.",
  ".ooooooooooo.",
  "ooOoooooooOoo",
  "ooooooooooooo",
  "ooOoooooooOoo",
  "ooooooooooooo",
  "ooooooooooooo",
  "ooooooooooooo"
];

/** 趴着睡觉：头枕在左边，眯着眼。 */
const SLEEP: readonly string[] = [
  "......o....o..........",
  ".....oo...oo..........",
  "....oooooooooooo......",
  "..oooooooooooooooooo..",
  ".oooOooooOooooOoooooo.",
  "ooooOooooOooooOooooooo",
  "oowewwewoooooooooooooo",
  "oowwwwwwoooooooooooooo",
  ".owwnnwwwooooooooooooo",
  "..owwwwwwoooooooooooo."
];

/** 趴键盘：身体摊成一条面包。 */
const LOAF: readonly string[] = [
  "....ooooooooo....",
  "..ooooooooooooo..",
  ".oooOooooOoooooo.",
  "oooOooooOooooOooo",
  "ooooooooooooooooo",
  "oowwwwwwooooooooo",
  ".owwwwwwwwoooooo.",
  "..oooooooooooooo."
];

// ---- 明暗 ----

function isRamp(index: number, ramp: RampName): boolean {
  return index > 0 && Math.floor((index - 1) / 6) === RAMP_INDEX[ramp];
}

function isFur(index: number): boolean {
  return isRamp(index, "orange") || isRamp(index, "cream");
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
      if (isFur(value) && c.get(x, y + 2) > 0) {
        c.set(x, y, shift(value, -1));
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

/** 尾巴：两像素粗，末端白色，中段带环纹。 */
function tail(c: PixelCanvas, points: readonly Point[]): void {
  points.forEach(([x, y], index) => {
    const color = index >= points.length - 3 ? WHITE : index % 3 === 1 ? FUR_DARK : FUR;
    c.rect(x, y, 2, 2, color);
  });
}

/** 腿：两像素宽，从身体下沿伸到地面，脚掌是白的。dx 是脚的前后偏移。 */
function leg(c: PixelCanvas, x: number, top: number, dx: number, far: boolean): void {
  const bottom = far ? 29 : 30;
  const base = far ? FUR_DARK : FUR;
  const paw = far ? WHITE_SHADE : WHITE;
  for (let y = top; y <= bottom; y += 1) {
    const t = (y - top) / Math.max(1, bottom - top);
    c.rect(x + Math.round(dx * t), y, 2, 1, y >= bottom - 1 ? paw : base);
  }
}

function closeEyes(c: PixelCanvas, hx: number, hy: number): void {
  for (const ex of [2, 8]) {
    c.set(hx + ex, hy + 5, FUR);
    c.set(hx + ex, hy + 6, FUR);
    c.set(hx + ex, hy + 7, EYE);
    c.set(hx + ex + (ex === 2 ? 1 : -1), hy + 7, EYE);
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
  const torsoY = (down ? 21 : 19) + o.bob;
  const legTop = torsoY + 6;
  const tailPoints = path([
    [24, torsoY + 1],
    [26, torsoY - 2],
    [27, torsoY - 7],
    [26, torsoY - 9]
  ]);
  leg(c, 15, legTop, o.legs[1], true);
  leg(c, 23, legTop, o.legs[3], true);
  if (!o.away) {
    tail(c, tailPoints);
  }
  c.stamp(11, torsoY, TORSO, MAP);
  if (o.away) {
    tail(c, tailPoints);
  }
  if (o.paw) {
    const [px, py] = o.paw;
    for (let i = 0; i <= 4; i += 1) {
      c.rect(12 - i, 24 - Math.round(((24 - py) * i) / 4), 2, 2, FUR);
    }
    c.rect(px, py, 2, 2, WHITE);
  } else {
    leg(c, 12, legTop, o.legs[0], false);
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
  const hx = o.away ? 3 : 2;
  const hy = down ? 21 : (o.away ? 13 : 14) + o.bob;
  c.stamp(hx, hy, head, MAP);
  // 项圈和小牌：只露出一小段。
  c.set(hx + 10, hy + 7, COLLAR);
  c.set(hx + 10, hy + 8, COLLAR);
  c.set(hx + 11, hy + 9, COLLAR);
  c.set(hx + 10, hy + 9, TAG);
}

function drawSit(c: PixelCanvas, away: boolean, variant: number, eyesClosed: boolean): void {
  c.stamp(9, 19, away ? SIT_BACK : SIT_FRONT, MAP);
  if (away) {
    tail(
      c,
      path(
        variant === 0
          ? [[20, 29], [15, 30], [11, 29], [9, 27]]
          : [[20, 29], [16, 30], [12, 30], [9, 28]]
      )
    );
  } else {
    tail(
      c,
      path(
        variant === 0
          ? [[21, 29], [25, 29], [26, 27], [25, 25]]
          : [[21, 29], [25, 30], [27, 28], [27, 26]]
      )
    );
    // 前爪
    c.rect(13, 29, 2, 2, WHITE);
    c.rect(17, 29, 2, 2, WHITE);
    c.set(15, 30, WHITE_SHADE);
    c.set(16, 30, WHITE_SHADE);
  }
  const hy = variant === 1 && !away ? 9 : 10;
  c.stamp(10, hy, away ? HEAD_FAR : HEAD_NEAR, MAP);
  if (eyesClosed && !away) {
    closeEyes(c, 10, hy);
  }
  if (!away) {
    for (let x = 12; x <= 18; x += 1) {
      c.set(x, 20, COLLAR);
    }
    c.set(15, 21, TAG);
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
  tail(c, path([[26, 27], [26, 29], [23, 30], [18, 30]]));
}

function drawLoaf(c: PixelCanvas, sleepy: boolean): void {
  // 版面来自 scene/catLoaf.ts：场景测试按同一份版面核对猫与键盘的遮挡关系。
  c.stamp(LOAF_BODY.x, LOAF_BODY.y, LOAF, MAP);
  tail(
    c,
    path([
      [LOAF_TAIL.x, LOAF_TAIL.y + 3],
      [LOAF_TAIL.x + 2, LOAF_TAIL.y + 2],
      [LOAF_TAIL.x + 2, LOAF_TAIL.y]
    ])
  );
  c.stamp(LOAF_HEAD.x, LOAF_HEAD.y, HEAD_NEAR, MAP);
  if (sleepy) {
    closeEyes(c, LOAF_HEAD.x, LOAF_HEAD.y);
  }
  c.set(15, 27, COLLAR);
  c.set(16, 28, COLLAR);
  c.set(15, 28, TAG);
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
            c.set(6, 29, WHITE);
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
