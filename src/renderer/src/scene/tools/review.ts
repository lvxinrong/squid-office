// 美术审阅用的拼图工具：把若干精灵放大后排在一张图上，方便人眼检查像素。
// 只在开发时使用，不进入应用。

import { RAMPS } from "./palette";
import { encodePng } from "./png";

export interface ReviewItem {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  a: [".#.", "#.#", "###", "#.#", "#.#"],
  b: ["##.", "#.#", "##.", "#.#", "##."],
  c: [".##", "#..", "#..", "#..", ".##"],
  d: ["##.", "#.#", "#.#", "#.#", "##."],
  e: ["###", "#..", "##.", "#..", "###"],
  f: ["###", "#..", "##.", "#..", "#.."],
  g: [".##", "#..", "#.#", "#.#", ".##"],
  h: ["#.#", "#.#", "###", "#.#", "#.#"],
  i: ["###", ".#.", ".#.", ".#.", "###"],
  j: ["..#", "..#", "..#", "#.#", ".#."],
  k: ["#.#", "#.#", "##.", "#.#", "#.#"],
  l: ["#..", "#..", "#..", "#..", "###"],
  m: ["#.#", "###", "###", "#.#", "#.#"],
  n: ["##.", "#.#", "#.#", "#.#", "#.#"],
  o: [".#.", "#.#", "#.#", "#.#", ".#."],
  p: ["##.", "#.#", "##.", "#..", "#.."],
  q: ["##.", "#.#", "#.#", "##.", "..#"],
  r: ["##.", "#.#", "#..", "#..", "#.."],
  s: [".##", "#..", ".#.", "..#", "##."],
  t: ["#..", "###", "#..", "#..", ".##"],
  u: ["#.#", "#.#", "#.#", "#.#", "###"],
  v: ["#.#", "#.#", "#.#", "#.#", ".#."],
  w: ["#.#", "#.#", "###", "###", "#.#"],
  x: ["#.#", "#.#", ".#.", "#.#", "#.#"],
  y: ["#.#", "#.#", ".#.", ".#.", "#.."],
  z: ["###", "..#", ".#.", "#..", "###"],
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": [".#.", "##.", ".#.", ".#.", "###"],
  "2": ["##.", "..#", ".#.", "#..", "###"],
  "3": ["##.", "..#", ".#.", "..#", "##."],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "##.", "..#", "##."],
  "6": [".##", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", ".#.", ".#.", ".#."],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "##."],
  "-": ["...", "...", "###", "...", "..."],
  ".": ["...", "...", "...", "...", ".#."],
  ":": ["...", ".#.", "...", ".#.", "..."],
  "/": ["..#", "..#", ".#.", "#..", "#.."],
  "_": ["...", "...", "...", "...", "###"],
  "@": [".#.", "#.#", "###", "#.#", ".#."],
  " ": ["...", "...", "...", "...", "..."]
};

export const INK: readonly [number, number, number] = [36, 32, 29];
export const LABEL: readonly [number, number, number] = [205, 191, 159];

export function textWidth(text: string, scale: number): number {
  return text.length * 4 * scale - scale;
}

export function drawText(
  out: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  text: string,
  scale: number,
  color: readonly [number, number, number] = LABEL
): void {
  let cursor = x;
  for (const raw of text.toLowerCase()) {
    const glyph = GLYPHS[raw] ?? GLYPHS[" "] ?? [];
    for (let j = 0; j < glyph.length; j += 1) {
      const row = glyph[j] ?? "";
      for (let i = 0; i < row.length; i += 1) {
        if (row[i] !== "#") {
          continue;
        }
        for (let sy = 0; sy < scale; sy += 1) {
          for (let sx = 0; sx < scale; sx += 1) {
            const px = cursor + i * scale + sx;
            const py = y + j * scale + sy;
            if (px < 0 || py < 0 || px >= width || py >= height) {
              continue;
            }
            const o = (py * width + px) * 4;
            out[o] = color[0];
            out[o + 1] = color[1];
            out[o + 2] = color[2];
            out[o + 3] = 255;
          }
        }
      }
    }
    cursor += 4 * scale;
  }
}

/** 裁掉透明边，只留内容外加一圈留白。审阅时更容易看清比例。 */
export function cropItem(item: ReviewItem, pad = 2): ReviewItem {
  let minX = item.width;
  let minY = item.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < item.height; y += 1) {
    for (let x = 0; x < item.width; x += 1) {
      if ((item.rgba[(y * item.width + x) * 4 + 3] ?? 0) > 0) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  if (maxX < 0) {
    return item;
  }
  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const x1 = Math.min(item.width, maxX + 1 + pad);
  const y1 = Math.min(item.height, maxY + 1 + pad);
  const width = x1 - x0;
  const height = y1 - y0;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const s = ((y0 + y) * item.width + x0 + x) * 4;
      const d = (y * width + x) * 4;
      rgba[d] = item.rgba[s] ?? 0;
      rgba[d + 1] = item.rgba[s + 1] ?? 0;
      rgba[d + 2] = item.rgba[s + 2] ?? 0;
      rgba[d + 3] = item.rgba[s + 3] ?? 0;
    }
  }
  return { label: item.label, width, height, rgba };
}

export interface SheetOptions {
  readonly scale: number;
  readonly background?: readonly [number, number, number];
  readonly maxWidth?: number;
  readonly title?: string;
}

export function renderSheet(items: readonly ReviewItem[], options: SheetOptions): Uint8Array {
  const scale = options.scale;
  const background = options.background ?? INK;
  const gap = 12;
  const fontScale = Math.max(1, Math.round(scale / 2));
  const labelHeight = 5 * fontScale + 4;
  const placed: { item: ReviewItem; x: number; y: number; w: number; h: number }[] = [];
  let x = gap;
  let y = gap;
  let rowHeight = 0;
  let used = 0;
  for (const item of items) {
    const w = Math.max(item.width * scale, textWidth(item.label, fontScale));
    const h = item.height * scale + labelHeight;
    if (x > gap && x + w + gap > (options.maxWidth ?? 1600)) {
      used = Math.max(used, x);
      x = gap;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    placed.push({ item, x, y, w, h });
    x += w + gap;
    rowHeight = Math.max(rowHeight, h);
  }
  used = Math.max(used, x);
  const titleHeight = options.title ? 5 * fontScale + gap : 0;
  const width = used + gap;
  const height = y + rowHeight + gap + titleHeight;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = background[0];
    out[i * 4 + 1] = background[1];
    out[i * 4 + 2] = background[2];
    out[i * 4 + 3] = 255;
  }
  if (options.title) {
    drawText(out, width, height, gap, gap, options.title, fontScale);
  }
  for (const { item, x: ix, y: iy } of placed) {
    for (let py = 0; py < item.height * scale; py += 1) {
      for (let px = 0; px < item.width * scale; px += 1) {
        const sx = Math.floor(px / scale);
        const sy = Math.floor(py / scale);
        const s = (sy * item.width + sx) * 4;
        const alpha = item.rgba[s + 3] ?? 0;
        if (alpha === 0) {
          continue;
        }
        const d = ((iy + titleHeight + py) * width + ix + px) * 4;
        out[d] = item.rgba[s] ?? 0;
        out[d + 1] = item.rgba[s + 1] ?? 0;
        out[d + 2] = item.rgba[s + 2] ?? 0;
        out[d + 3] = 255;
      }
    }
    drawText(
      out,
      width,
      height,
      ix,
      iy + titleHeight + item.height * scale + 3,
      item.label,
      fontScale
    );
  }
  return encodePng(width, height, out);
}

export function renderPalette(scale: number): Uint8Array {
  const cell = 14 * scale;
  const label = 6 * Math.max(1, Math.round(scale / 2));
  const width = 6 * cell + 80 + label;
  const height = RAMPS.length * cell;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = INK[0];
    out[i * 4 + 1] = INK[1];
    out[i * 4 + 2] = INK[2];
    out[i * 4 + 3] = 255;
  }
  RAMPS.forEach((ramp, rampIndex) => {
    ramp.colors.forEach((hex, step) => {
      const value = Number.parseInt(hex.slice(1), 16);
      const r = (value >> 16) & 0xff;
      const g = (value >> 8) & 0xff;
      const b = value & 0xff;
      for (let py = 0; py < cell - 2; py += 1) {
        for (let px = 0; px < cell - 2; px += 1) {
          const d = ((rampIndex * cell + py) * width + step * cell + px) * 4;
          out[d] = r;
          out[d + 1] = g;
          out[d + 2] = b;
          out[d + 3] = 255;
        }
      }
    });
    drawText(out, width, height, 6 * cell + 8, rampIndex * cell + 2, ramp.name, Math.max(1, Math.round(scale / 2)));
  });
  return encodePng(width, height, out);
}
