// 索引色像素画布。所有资源先画成调色板索引，再统一转成 RGBA，
// 这样描边、明暗和调色都发生在同一套颜色里。

export type OutlineMode = "outer" | "inner";

export class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height);
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  get(x: number, y: number): number {
    return this.inside(x, y) ? (this.data[y * this.width + x] ?? 0) : 0;
  }

  set(x: number, y: number, color: number): void {
    if (color > 0 && this.inside(x, y)) {
      this.data[y * this.width + x] = color;
    }
  }

  erase(x: number, y: number): void {
    if (this.inside(x, y)) {
      this.data[y * this.width + x] = 0;
    }
  }

  rect(x: number, y: number, w: number, h: number, color: number): void {
    for (let j = 0; j < h; j += 1) {
      for (let i = 0; i < w; i += 1) {
        this.set(x + i, y + j, color);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, color: number): void {
    let x = x0;
    let y = y0;
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let error = dx + dy;
    for (;;) {
      this.set(x, y, color);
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

  /** 实心椭圆，按像素中心采样。 */
  ellipse(cx: number, cy: number, rx: number, ry: number, color: number): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
        const nx = (x + 0.5 - cx) / rx;
        const ny = (y + 0.5 - cy) / ry;
        if (nx * nx + ny * ny <= 1) {
          this.set(x, y, color);
        }
      }
    }
  }

  /** 用字符画盖章。map 把字符映射到调色板索引，"." 和空格表示跳过。 */
  stamp(
    x: number,
    y: number,
    rows: readonly string[],
    map: Readonly<Record<string, number>>,
    flip = false
  ): void {
    for (let j = 0; j < rows.length; j += 1) {
      const row = rows[j] ?? "";
      const w = row.length;
      for (let i = 0; i < w; i += 1) {
        const ch = row[flip ? w - 1 - i : i] ?? ".";
        if (ch === "." || ch === " ") {
          continue;
        }
        const color = map[ch];
        if (color !== undefined) {
          this.set(x + i, y + j, color);
        }
      }
    }
  }

  /** 把另一张画布贴过来，只覆盖非透明像素。 */
  blit(source: PixelCanvas, dx: number, dy: number, flip = false): void {
    for (let y = 0; y < source.height; y += 1) {
      for (let x = 0; x < source.width; x += 1) {
        const color = source.get(flip ? source.width - 1 - x : x, y);
        if (color > 0) {
          this.set(dx + x, dy + y, color);
        }
      }
    }
  }

  /** 描边：outer 给透明像素上色，inner 把边缘像素改色。只看上下左右四邻域。 */
  outline(color: number, mode: OutlineMode = "outer"): void {
    const mask = new Uint8Array(this.width * this.height);
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const self = this.get(x, y) > 0;
        const touches =
          this.get(x - 1, y) > 0 ||
          this.get(x + 1, y) > 0 ||
          this.get(x, y - 1) > 0 ||
          this.get(x, y + 1) > 0;
        const hit = mode === "outer" ? !self && touches : self && !touches;
        if (hit) {
          mask[y * this.width + x] = 1;
        }
      }
    }
    for (let i = 0; i < mask.length; i += 1) {
      if (mask[i] === 1) {
        this.data[i] = color;
      }
    }
  }

  /** 非透明像素的包围盒，没有像素时返回 null。 */
  bounds(): { x: number; y: number; w: number; h: number } | null {
    let minX = this.width;
    let minY = this.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        if (this.get(x, y) > 0) {
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      }
    }
    if (maxX < 0) {
      return null;
    }
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  toRGBA(palette: Uint8Array): Uint8Array {
    const out = new Uint8Array(this.width * this.height * 4);
    for (let i = 0; i < this.data.length; i += 1) {
      const index = (this.data[i] ?? 0) * 4;
      out[i * 4] = palette[index] ?? 0;
      out[i * 4 + 1] = palette[index + 1] ?? 0;
      out[i * 4 + 2] = palette[index + 2] ?? 0;
      out[i * 4 + 3] = palette[index + 3] ?? 0;
    }
    return out;
  }
}
