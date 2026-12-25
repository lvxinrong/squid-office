// 离线房间预览：按场景的分层规则把资源拼成一间办公室，
// 用来在没有界面的情况下检查构图、遮挡和光照。

import type { OfficeMap } from "../../../../shared/world";
import { decorFor } from "../decor";
import { TILE_UNITS, WALL_HEIGHT, resolveFloor, resolvePlacement } from "../placement";
import type { BuildResult } from "./build";
import { PALETTE_RGBA } from "./palette";
import { drawText } from "./review";

export interface PreviewActor {
  readonly label: string;
  readonly spriteKey: string;
  /** 世界坐标（子单位）。 */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 精灵表里的帧名；不是精灵表时留空。 */
  readonly frame?: string;
  /** 在深度排序里相对同格家具的偏移。 */
  readonly bias?: number;
  readonly flip?: boolean;
}

interface Item {
  readonly depth: number;
  readonly order: number;
  readonly draw: (ox: number, oy: number) => void;
}

export function renderRoom(
  build: BuildResult,
  map: OfficeMap,
  actors: readonly PreviewActor[],
  options: {
    readonly scale: number;
    readonly background: readonly [number, number, number];
    readonly labels?: boolean;
    /** 只输出房间像素坐标里的这一块（未缩放），方便放大检查局部。 */
    readonly focus?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  }
): { width: number; height: number; rgba: Uint8Array } {
  const sprites = build.sprites;
  const atlas = build.atlas;
  const cols = map.columns;
  const rows = map.rows;
  const left = -rows * 32 - 8;
  const right = cols * 32 + 8;
  const top = -WALL_HEIGHT - 24;
  const bottom = (cols + rows) * 16 + 10;
  const width = right - left;
  const height = bottom - top;
  const ox = -left;
  const oy = -top;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = options.background[0];
    rgba[i * 4 + 1] = options.background[1];
    rgba[i * 4 + 2] = options.background[2];
    rgba[i * 4 + 3] = 255;
  }

  const put = (
    spriteKey: string,
    wx: number,
    wy: number,
    wz: number,
    frame?: string,
    flip = false
  ): void => {
    const px = Math.round(ox + (wx - wy));
    const py = Math.round(oy + (wx + wy) / 2 - wz);
    const sprite = sprites.get(spriteKey);
    const sheet = frame ? build.sheets.get(spriteKey) : undefined;
    if (!sprite && !sheet) {
      return;
    }
    // 精灵表的像素要从表画布上按帧裁出来；普通精灵直接用整张图。
    const source = sprite ? sprite.rgba : (sheet?.toRGBA(PALETTE_RGBA) ?? new Uint8Array(0));
    const sourceWidth = sprite ? sprite.canvas.width : (sheet?.width ?? 0);
    let sx0 = 0;
    let sy0 = 0;
    let sw = sprite ? sprite.canvas.width : 0;
    let sh = sprite ? sprite.canvas.height : 0;
    let originY = sprite ? sprite.oy : 0;
    let anchor = sprite ? sprite.ox : 0;
    if (frame) {
      const meta = atlas.sheets[spriteKey]?.frames[frame];
      if (!meta) {
        return;
      }
      sx0 = meta.x;
      sy0 = meta.y;
      sw = meta.w;
      sh = meta.h;
      originY = meta.h;
      anchor = Math.floor(sw / 2);
    }
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const s = ((sy0 + y) * sourceWidth + sx0 + (flip ? sw - 1 - x : x)) * 4;
        const a = source[s + 3] ?? 0;
        if (a === 0) {
          continue;
        }
        const dx = px - anchor + x;
        const dy = py - originY + y;
        if (dx < 0 || dy < 0 || dx >= width || dy >= height) {
          continue;
        }
        const d = (dy * width + dx) * 4;
        if (a === 255 || rgba[d + 3] === 0) {
          rgba[d] = source[s] ?? 0;
          rgba[d + 1] = source[s + 1] ?? 0;
          rgba[d + 2] = source[s + 2] ?? 0;
          rgba[d + 3] = 255;
        } else {
          const k = a / 255;
          rgba[d] = Math.round((source[s] ?? 0) * k + (rgba[d] ?? 0) * (1 - k));
          rgba[d + 1] = Math.round((source[s + 1] ?? 0) * k + (rgba[d + 1] ?? 0) * (1 - k));
          rgba[d + 2] = Math.round((source[s + 2] ?? 0) * k + (rgba[d + 2] ?? 0) * (1 - k));
        }
      }
    }
  };

  // 墙
  for (let j = 0; j < rows; j += 1) {
    put("wall-left", -16, j * TILE_UNITS, 0);
  }
  for (let i = 0; i < cols; i += 1) {
    put("wall-right", i * TILE_UNITS, -16, 0);
  }
  put("wall-left-end", -16, rows * TILE_UNITS - 16, 0);
  put("wall-right-end", cols * TILE_UNITS - 16, -16, 0);

  const placements = [...map.furniture, ...decorFor(map)].map((p) => resolvePlacement(p, atlas));
  for (const p of placements) {
    if (p.layer === "wall") {
      put(p.spriteKey, p.x, p.y, 0, undefined, p.mirror);
    }
  }

  // 地面
  for (const tile of resolveFloor(map, atlas)) {
    put(tile.spriteKey, tile.tileX * TILE_UNITS, tile.tileY * TILE_UNITS, 0);
  }
  for (let i = 0; i < cols; i += 1) {
    put("floor-edge-left", i * TILE_UNITS, (rows - 1) * TILE_UNITS, 0);
  }
  for (let j = 0; j < rows; j += 1) {
    put("floor-edge-right", (cols - 1) * TILE_UNITS, j * TILE_UNITS, 0);
  }

  for (const p of placements) {
    if (p.layer === "decal") {
      put(p.spriteKey, p.x, p.y, 0, undefined, p.mirror);
    }
  }
  for (const p of placements) {
    if (p.layer === "wall" && p.wall === "right" && atlas.sprites[p.spriteKey]?.kind === "wall" && p.spriteKey.startsWith("window")) {
      put("fx-window-light", p.x, p.y, 0);
    }
  }
  for (const p of placements) {
    if (p.layer === "object" && p.shadowKey) {
      put(p.shadowKey, p.x, p.y, 0);
    }
  }

  // 物体：按深度排序
  const items: Item[] = [];
  let order = 0;
  for (const p of placements) {
    if (p.layer !== "object") {
      continue;
    }
    items.push({
      depth: p.depth,
      order: order++,
      draw: (ax, ay) => {
        put(p.spriteKey, p.x, p.y, 0, undefined, p.mirror);
        void ax;
        void ay;
      }
    });
    if (p.backKey) {
      // 靠背画在坐在上面的人之后：深度略大于椅子占地中心，小于前一格的人。
      items.push({
        depth: p.depth + 0.75,
        order: order++,
        draw: () => {
          put(p.backKey ?? "", p.x, p.y, 0, undefined, p.mirror);
        }
      });
    }
  }
  for (const actor of actors) {
    items.push({
      depth: (actor.x + actor.y) / TILE_UNITS + (actor.bias ?? 0),
      order: order++,
      draw: () => {
        put(actor.spriteKey, actor.x, actor.y, actor.z, actor.frame, actor.flip ?? false);
      }
    });
  }
  items.sort((a, b) => a.depth - b.depth || a.order - b.order);
  for (const it of items) {
    it.draw(ox, oy);
  }

  const scale = options.scale;
  const fx0 = Math.max(0, Math.min(width - 1, Math.floor(options.focus?.x ?? 0)));
  const fy0 = Math.max(0, Math.min(height - 1, Math.floor(options.focus?.y ?? 0)));
  const fw = Math.max(1, Math.min(width - fx0, Math.floor(options.focus?.w ?? width)));
  const fh = Math.max(1, Math.min(height - fy0, Math.floor(options.focus?.h ?? height)));
  const outW = fw * scale;
  const outH = fh * scale;
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const s = ((fy0 + Math.floor(y / scale)) * width + fx0 + Math.floor(x / scale)) * 4;
      const d = (y * outW + x) * 4;
      out[d] = rgba[s] ?? 0;
      out[d + 1] = rgba[s + 1] ?? 0;
      out[d + 2] = rgba[s + 2] ?? 0;
      out[d + 3] = 255;
    }
  }
  if (options.labels) {
    for (const p of placements) {
      const px = Math.round((ox + (p.x - p.y) - fx0) * scale);
      const py = Math.round((oy + (p.x + p.y) / 2 - fy0) * scale);
      drawText(out, outW, outH, px - 20, py - 4, p.id, 2, [255, 255, 255]);
    }
  }
  return { width: outW, height: outH, rgba: out };
}

