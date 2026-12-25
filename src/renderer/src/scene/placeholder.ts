// 资源缺失时的占位纹理：一眼能看出"这里缺东西"，又不会抢走画面的注意力。
//
// 占位纹理按尺寸缓存并引用计数：场景和角色各取各的，最后一个使用者释放时才销毁。

import { CanvasSource, Texture } from "pixi.js";

interface Entry {
  readonly texture: Texture;
  refs: number;
}

const cache = new Map<string, Entry>();

function drawPlaceholder(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    return canvas;
  }
  context.fillStyle = "rgba(217, 164, 65, 0.16)";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "rgba(217, 164, 65, 0.9)";
  context.lineWidth = 1;
  context.setLineDash([3, 2]);
  context.strokeRect(0.5, 0.5, width - 1, height - 1);
  context.beginPath();
  context.moveTo(0.5, 0.5);
  context.lineTo(width - 0.5, height - 0.5);
  context.moveTo(width - 0.5, 0.5);
  context.lineTo(0.5, height - 0.5);
  context.stroke();
  return canvas;
}

/** 取一张指定尺寸的占位纹理，使用完要调用 releasePlaceholderTexture。 */
export function acquirePlaceholderTexture(width: number, height: number): Texture {
  const w = Math.max(4, Math.round(width));
  const h = Math.max(4, Math.round(height));
  const key = w + "x" + h;
  const existing = cache.get(key);
  if (existing) {
    existing.refs += 1;
    return existing.texture;
  }
  const texture = new Texture({
    source: new CanvasSource({ resource: drawPlaceholder(w, h), scaleMode: "nearest" })
  });
  cache.set(key, { texture, refs: 1 });
  return texture;
}

export function releasePlaceholderTexture(texture: Texture): void {
  for (const [key, entry] of cache) {
    if (entry.texture !== texture) {
      continue;
    }
    entry.refs -= 1;
    if (entry.refs <= 0) {
      cache.delete(key);
      texture.destroy(true);
    }
    return;
  }
}
