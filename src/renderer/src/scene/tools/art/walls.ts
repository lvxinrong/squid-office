// 墙体、窗户与窗光。

import { PixelCanvas } from "../canvas";
import { IsoCanvas, colorOf, mat, type WallSide } from "../iso";
import { mulberry32 } from "../rng";
import type { SpriteDef } from "../registry";

export const WALL_HEIGHT = 96;

/** 墙面配色：窗在右墙（y = 0），所以右墙背光，左墙（x = 0）迎着窗光。 */
function wallColor(side: WallSide, z: number, u: number): number {
  const lit = side === "left";
  if (z < 4) {
    return colorOf(mat("walnut", lit ? 2 : 3));
  }
  if (z < 24) {
    const groove = u % 16 < 2;
    return colorOf(mat("teal", (lit ? 2 : 3) + (groove ? 1 : 0)));
  }
  if (z < 26) {
    return colorOf(mat("walnut", lit ? 1 : 2));
  }
  if (z >= WALL_HEIGHT - 2) {
    return colorOf(mat("cream", lit ? 2 : 3));
  }
  return colorOf(mat("cream", lit ? 1 : 2));
}

function drawWallTile(c: IsoCanvas, side: WallSide): void {
  c.wallPlane(side, -16, 16, 0, WALL_HEIGHT, (u, v) => wallColor(side, WALL_HEIGHT - 1 - v, u));
  if (side === "left") {
    c.plane(WALL_HEIGHT, -4, -16, 0, 16, () => colorOf(mat("cream", 0)));
  } else {
    c.plane(WALL_HEIGHT, -16, -4, 16, 0, () => colorOf(mat("cream", 1)));
  }
}

function drawWallEnd(c: IsoCanvas, side: WallSide): void {
  // 墙体断口：朝 +y 的断面背光，朝 +x 的断面居中。
  const spec =
    side === "left"
      ? { x0: -4, x1: 0, y0: 0, y1: 0 }
      : { x0: 0, x1: 0, y0: -4, y1: 0 };
  c.box({
    ...spec,
    z0: 0,
    z1: WALL_HEIGHT,
    top: null,
    mat: mat("cream", side === "left" ? 3 : 2)
  });
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** 黄昏的天空：自上而下由靛蓝过渡到暖金，用 4×4 有序抖动衔接色带。 */
function skyStep(x: number, y: number): number {
  const p = Math.max(0, Math.min(1, y / 40));
  const value = (1 - p) * 5;
  const base = Math.floor(value);
  const threshold = ((BAYER4[(y & 3) * 4 + (x & 3)] ?? 0) + 0.5) / 16;
  return Math.min(5, base + (value - base > threshold ? 1 : 0));
}

/** 一整条城市天际线（透明底），两扇窗各取其中一段。 */
function cityLayer(width: number, height: number, seed: number): PixelCanvas {
  const city = new PixelCanvas(width, height);
  const rand = mulberry32(seed);
  const far = colorOf(mat("dusk", 2));
  const farTop = colorOf(mat("dusk", 1));
  let x = -2;
  while (x < width) {
    const w = 3 + Math.floor(rand() * 6);
    const h = 12 + Math.floor(rand() * 16);
    city.rect(x, height - h, w, h, far);
    city.rect(x, height - h, w, 1, farTop);
    x += w + (rand() < 0.3 ? 1 : 0);
  }
  const near = colorOf(mat("dusk", 4));
  const nearLit = colorOf(mat("dusk", 3));
  const lampA = colorOf(mat("sun", 1));
  const lampB = colorOf(mat("sun", 2));
  x = -3;
  while (x < width) {
    const w = 5 + Math.floor(rand() * 7);
    const h = 7 + Math.floor(rand() * 13);
    const top = height - h;
    city.rect(x, top, w, h, near);
    city.rect(x, top, 1, h, nearLit);
    for (let wy = top + 2; wy < height - 1; wy += 3) {
      for (let wx = x + 2; wx < x + w - 1; wx += 2) {
        if (rand() < 0.38) {
          city.set(wx, wy, rand() < 0.6 ? lampA : lampB);
        }
      }
    }
    if (rand() < 0.3) {
      const ax = x + Math.floor(w / 2);
      for (let k = 1; k <= 4; k += 1) {
        city.set(ax, top - k, near);
      }
      city.set(ax, top - 5, colorOf(mat("coral", 2)));
    }
    x += w + (rand() < 0.35 ? 1 : 0) + (rand() < 0.2 ? 2 : 0);
  }
  return city;
}

function windowTexture(city: PixelCanvas, offsetX: number, sunX: number | null): PixelCanvas {
  const tex = new PixelCanvas(64, 54);
  const rand = mulberry32(offsetX * 31 + 5);
  for (let y = 0; y < 54; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      tex.set(x, y, colorOf(mat("sky", skyStep(x + offsetX, y))));
    }
  }
  // 几道被夕阳染亮的薄云
  for (let i = 0; i < 4; i += 1) {
    const y = 8 + Math.floor(rand() * 16);
    const x0 = Math.floor(rand() * 50);
    const length = 8 + Math.floor(rand() * 14);
    for (let x = x0; x < Math.min(64, x0 + length); x += 1) {
      const step = skyStep(x + offsetX, y);
      tex.set(x, y, colorOf(mat("sky", Math.max(0, step - 1))));
      if (x > x0 + 1 && x < x0 + length - 2) {
        const below = skyStep(x + offsetX, y + 1);
        tex.set(x, y + 1, colorOf(mat("sky", Math.max(0, below - 1))));
      }
    }
  }
  // 远处的落日
  for (let y = 30; y < 42 && sunX !== null; y += 1) {
    for (let x = sunX - 5; x <= sunX + 5; x += 1) {
      const dx = x + 0.5 - sunX;
      const dy = y + 0.5 - 36;
      if (dx * dx + dy * dy <= 20) {
        tex.set(x, y, colorOf(mat("paper", 0)));
      }
    }
  }
  for (let y = 0; y < 54; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const color = city.get(x + offsetX, y);
      if (color > 0) {
        tex.set(x, y, color);
      }
    }
  }
  // 窗楣在玻璃上沿投下的影子
  for (let x = 2; x < 62; x += 1) {
    if (tex.get(x, 3) === colorOf(mat("sky", skyStep(x + offsetX, 3)))) {
      tex.set(x, 3, colorOf(mat("sky", Math.min(5, skyStep(x + offsetX, 3) + 1))));
    }
    if ((x & 1) === 0 && tex.get(x, 4) === colorOf(mat("sky", skyStep(x + offsetX, 4)))) {
      tex.set(x, 4, colorOf(mat("sky", Math.min(5, skyStep(x + offsetX, 4) + 1))));
    }
  }
  // 窗框：外框、中梃和横档
  const frame = colorOf(mat("night", 2));
  const frameLit = colorOf(mat("night", 1));
  tex.rect(0, 0, 64, 2, frame);
  tex.rect(0, 52, 64, 2, frame);
  tex.rect(0, 0, 2, 54, frame);
  tex.rect(62, 0, 2, 54, frame);
  tex.rect(30, 0, 2, 54, frame);
  tex.rect(0, 13, 64, 2, frame);
  tex.rect(30, 2, 1, 11, frameLit);
  tex.rect(30, 15, 1, 37, frameLit);
  tex.rect(2, 15, 28, 1, frameLit);
  tex.rect(32, 15, 30, 1, frameLit);
  return tex;
}

function drawWindow(c: IsoCanvas, side: WallSide, tex: PixelCanvas): void {
  c.wallPlane(
    side,
    -32,
    32,
    30,
    84,
    (u, v) => {
      if (side === "left") {
        if (u >= 62) {
          return colorOf(mat("cream", 1));
        }
        return tex.get(u + 2, v + 1);
      }
      if (u < 2) {
        return colorOf(mat("cream", 3));
      }
      return tex.get(u - 2, v + 1);
    }
  );
  if (side === "left") {
    c.box({ x0: 0, x1: 4, y0: -34, y1: 34, z0: 27, z1: 30, mat: mat("walnut", 2) });
  } else {
    c.box({ x0: -34, x1: 34, y0: 0, y1: 4, z0: 27, z1: 30, mat: mat("walnut", 2) });
  }
}

const CITY = cityLayer(128, 54, 20251225);
const WINDOW_A = windowTexture(CITY, 0, 46);
const WINDOW_B = windowTexture(CITY, 64, null);

function windowDef(key: string, side: WallSide, tex: PixelCanvas): SpriteDef {
  return {
    key,
    kind: "wall",
    wallSide: side,
    span: 64,
    height: 86,
    draw: (c) => {
      drawWindow(c, side, tex);
    }
  };
}

export const WALL_SPRITES: readonly SpriteDef[] = [
  {
    key: "wall-left",
    kind: "wall-tile",
    wallSide: "left",
    span: 32,
    height: WALL_HEIGHT,
    draw: (c) => {
      drawWallTile(c, "left");
    }
  },
  {
    key: "wall-right",
    kind: "wall-tile",
    wallSide: "right",
    span: 32,
    height: WALL_HEIGHT,
    draw: (c) => {
      drawWallTile(c, "right");
    }
  },
  {
    key: "wall-left-end",
    kind: "wall-tile",
    wallSide: "left",
    span: 32,
    height: WALL_HEIGHT,
    draw: (c) => {
      drawWallEnd(c, "left");
    }
  },
  {
    key: "wall-right-end",
    kind: "wall-tile",
    wallSide: "right",
    span: 32,
    height: WALL_HEIGHT,
    draw: (c) => {
      drawWallEnd(c, "right");
    }
  },
  windowDef("window", "left", WINDOW_A),
  windowDef("window-right", "right", WINDOW_A),
  windowDef("window-b", "left", WINDOW_B),
  windowDef("window-b-right", "right", WINDOW_B),
  {
    // 夕阳穿过右墙的窗，在地板上留下两块暖色光斑。锚点与窗户相同（墙脚中心）。
    key: "fx-window-light",
    kind: "fx",
    canvas: () => new IsoCanvas(128, 80, 64, 24, 0),
    tint: { rgb: [255, 222, 150], alpha: 66 },
    draw: (c) => {
      c.plane(0, -40, 2, 48, 66, (x, y) => {
        const along = y - 2;
        const xx = x - along * 0.2;
        if (xx < -30 || xx >= 30) {
          return undefined;
        }
        if (xx >= -1.5 && xx < 1.5) {
          return undefined;
        }
        if (along >= 26 && along < 29) {
          return undefined;
        }
        const edge =
          xx < -28 ||
          xx >= 28 ||
          along < 2 ||
          along >= 48 ||
          (along >= 24 && along < 31) ||
          (xx >= -3.5 && xx < 3.5);
        return edge ? 2 : 1;
      });
    }
  }
];
