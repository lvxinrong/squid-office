// 把资源定义编译成 PNG 与清单。纯计算，不碰文件系统。

import type { Atlas, SheetMeta, SpriteMeta } from "../atlasTypes";
import { PixelCanvas } from "./canvas";
import { IsoCanvas } from "./iso";
import { PALETTE_RGBA } from "./palette";
import { encodePng } from "./png";
import {
  rotatedKey,
  shadowCanvas,
  spriteCanvas,
  type ShadowBox,
  type SheetDef,
  type SpriteDef
} from "./registry";

export interface BuiltFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface BuiltSprite {
  readonly key: string;
  readonly canvas: PixelCanvas;
  readonly rgba: Uint8Array;
  /** 画布原点（占地中心或墙脚中心）在图片里的位置。 */
  readonly ox: number;
  readonly oy: number;
}

export interface BuildResult {
  readonly files: readonly BuiltFile[];
  readonly atlas: Atlas;
  readonly sprites: ReadonlyMap<string, BuiltSprite>;
  readonly sheets: ReadonlyMap<string, PixelCanvas>;
}

/** 每单位高度的投影长度（子单位）。光从右墙的窗户来，投影朝 +y。 */
export const SHADOW_REACH = 0.3;

const SHADOW_COLOR: readonly [number, number, number] = [40, 26, 48];
const SHADOW_ALPHA = 74;
const CONTACT_ALPHA = 104;

function defaultShadow(def: SpriteDef): readonly ShadowBox[] | false {
  if (def.shadow !== undefined) {
    return def.shadow;
  }
  if (def.kind !== "furniture") {
    return false;
  }
  const w = (def.footprint?.[0] ?? 1) * 32;
  const d = (def.footprint?.[1] ?? 1) * 32;
  const inset = 2;
  return [
    {
      x0: -w / 2 + inset,
      y0: -d / 2 + inset,
      x1: w / 2 - inset,
      y1: d / 2 - inset,
      h: def.height ?? 16
    }
  ];
}

function drawShadow(c: IsoCanvas, boxes: readonly ShadowBox[]): Uint8Array {
  const mask = new Uint8Array(c.width * c.height);
  const contact = new Uint8Array(c.width * c.height);
  const visit = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    target: Uint8Array
  ): void => {
    const [px0, py0] = c.project(x0, y1, 0);
    const [px1] = c.project(x1, y0, 0);
    const [qx0, qy0] = c.project(x0, y0, 0);
    const [qx1, qy1] = c.project(x1, y1, 0);
    for (let py = Math.floor(Math.min(py0, qy0)) - 1; py <= Math.ceil(Math.max(qy1, qy1)) + 1; py += 1) {
      for (let px = Math.floor(Math.min(px0, qx0)) - 1; px <= Math.ceil(Math.max(px1, qx1)) + 1; px += 1) {
        if (!c.inside(px, py)) {
          continue;
        }
        const A = 2 * (px - c.ox) + 1;
        const B = 2 * (py - c.oy) + 1;
        const X4 = 2 * B + A;
        const Y4 = 2 * B - A;
        if (X4 >= 4 * x0 && X4 < 4 * x1 && Y4 >= 4 * y0 && Y4 < 4 * y1) {
          target[py * c.width + px] = 1;
        }
      }
    }
  };
  for (const b of boxes) {
    const [ax, ay] = c.toWorld(b.x0, b.y0);
    const [bx, by] = c.toWorld(b.x1, b.y1);
    const X0 = Math.min(ax, bx);
    const X1 = Math.max(ax, bx);
    const Y0 = Math.min(ay, by);
    const Y1 = Math.max(ay, by);
    const reach = Math.round(b.h * SHADOW_REACH);
    visit(X0, Y0, X1, Y1 + reach, mask);
    // 接地处的一圈暗边：朝 +x 与 +y 两侧各两子单位。
    visit(X0, Y0, X1 + 2, Y1 + 2, contact);
  }
  const rgba = new Uint8Array(c.width * c.height * 4);
  for (let y = 0; y < c.height; y += 1) {
    for (let x = 0; x < c.width; x += 1) {
      const i = y * c.width + x;
      const solid = mask[i] === 1;
      const near = contact[i] === 1;
      if (!solid && !near) {
        continue;
      }
      const edge =
        (x > 0 && mask[i - 1] === 0) ||
        (x < c.width - 1 && mask[i + 1] === 0) ||
        (y > 0 && mask[i - c.width] === 0) ||
        (y < c.height - 1 && mask[i + c.width] === 0);
      if (!solid && ((x + y) & 1) === 1) {
        continue;
      }
      if (solid && edge && ((x + y) & 1) === 1) {
        continue;
      }
      rgba[i * 4] = SHADOW_COLOR[0];
      rgba[i * 4 + 1] = SHADOW_COLOR[1];
      rgba[i * 4 + 2] = SHADOW_COLOR[2];
      rgba[i * 4 + 3] = solid ? (near ? CONTACT_ALPHA : SHADOW_ALPHA) : SHADOW_ALPHA;
    }
  }
  return rgba;
}

function tintRgba(
  canvas: PixelCanvas,
  tint: { readonly rgb: readonly [number, number, number]; readonly alpha: number }
): Uint8Array {
  const rgba = new Uint8Array(canvas.width * canvas.height * 4);
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      const value = canvas.get(x, y);
      if (value === 0 || (value === 2 && ((x + y) & 1) === 1)) {
        continue;
      }
      const i = (y * canvas.width + x) * 4;
      rgba[i] = tint.rgb[0];
      rgba[i + 1] = tint.rgb[1];
      rgba[i + 2] = tint.rgb[2];
      rgba[i + 3] = tint.alpha;
    }
  }
  return rgba;
}

export function buildAssets(
  defs: readonly SpriteDef[],
  sheets: readonly SheetDef[]
): BuildResult {
  const files: BuiltFile[] = [];
  const sprites = new Map<string, BuiltSprite>();
  const sheetCanvases = new Map<string, PixelCanvas>();
  const meta: Record<string, SpriteMeta> = {};
  const sheetMeta: Record<string, SheetMeta> = {};

  for (const def of defs) {
    const rotations = def.rotations ?? [0];
    const variants: Record<string, string> = {};
    for (const rotation of rotations) {
      variants[String(rotation)] = rotatedKey(def.key, rotation);
    }
    for (const rotation of rotations) {
      const key = rotatedKey(def.key, rotation);
      const canvas = spriteCanvas(def, rotation);
      def.draw(canvas);
      if (def.post) {
        def.post(canvas);
      }
      const rgba = def.tint ? tintRgba(canvas, def.tint) : canvas.toRGBA(PALETTE_RGBA);
      files.push({ name: key + ".png", bytes: encodePng(canvas.width, canvas.height, rgba) });
      sprites.set(key, { key, canvas, rgba, ox: canvas.ox, oy: canvas.oy });

      const shadowBoxes = defaultShadow(def);
      let shadowKey: string | undefined;
      if (shadowBoxes && shadowBoxes.length > 0) {
        const reach = Math.max(...shadowBoxes.map((b) => Math.round(b.h * SHADOW_REACH)));
        const sc = shadowCanvas(
          def.footprint?.[0] ?? 1,
          def.footprint?.[1] ?? 1,
          reach,
          rotation
        );
        const shadowRgba = drawShadow(sc, shadowBoxes);
        shadowKey = "shadow-" + key;
        files.push({
          name: shadowKey + ".png",
          bytes: encodePng(sc.width, sc.height, shadowRgba)
        });
        sprites.set(shadowKey, { key: shadowKey, canvas: sc, rgba: shadowRgba, ox: sc.ox, oy: sc.oy });
        meta[shadowKey] = {
          file: shadowKey + ".png",
          width: sc.width,
          height: sc.height,
          kind: "shadow",
          // 阴影画布的原点就是占地中心在地面的接触点，必须写进清单，
          // 否则运行时会回退到底部中心，阴影整体上移。
          origin: [sc.ox, sc.oy]
        };
      }

      const entry: SpriteMeta = {
        file: key + ".png",
        width: canvas.width,
        height: canvas.height,
        kind: def.kind,
        ...(def.footprint ? { footprint: def.footprint } : {}),
        ...(def.height !== undefined ? { tall: def.height } : {}),
        ...(def.surface !== undefined ? { surface: def.surface } : {}),
        ...(def.back ? { back: rotatedKey(def.back, rotation) } : {}),
        origin: [canvas.ox, canvas.oy],
        ...(def.wallSide ? { wallSide: def.wallSide } : {}),
        ...(rotation === 0 && rotations.length > 1 ? { rotations: variants } : {}),
        ...(def.mirror ? { mirror: true } : {}),
        ...(shadowKey ? { shadow: shadowKey } : {})
      };
      meta[key] = entry;
    }
  }

  for (const sheet of sheets) {
    const canvas = new PixelCanvas(sheet.frameWidth * sheet.frames.length, sheet.frameHeight);
    const frames: Record<string, { x: number; y: number; w: number; h: number; ms: number }> = {};
    sheet.frames.forEach((frame, index) => {
      const cell = new IsoCanvas(sheet.frameWidth, sheet.frameHeight, 0, 0, 0);
      frame.draw(cell);
      canvas.blit(cell, index * sheet.frameWidth, 0);
      frames[frame.name] = {
        x: index * sheet.frameWidth,
        y: 0,
        w: sheet.frameWidth,
        h: sheet.frameHeight,
        ms: frame.ms
      };
    });
    files.push({
      name: sheet.key + ".png",
      bytes: encodePng(canvas.width, canvas.height, canvas.toRGBA(PALETTE_RGBA))
    });
    sheetCanvases.set(sheet.key, canvas);
    sheetMeta[sheet.key] = {
      file: sheet.key + ".png",
      frameWidth: sheet.frameWidth,
      frameHeight: sheet.frameHeight,
      frames
    };
  }

  return {
    files,
    atlas: { version: 1, sprites: meta, sheets: sheetMeta },
    sprites,
    sheets: sheetCanvases
  };
}
