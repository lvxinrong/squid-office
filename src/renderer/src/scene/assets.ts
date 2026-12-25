// 场景用到的像素资源：按清单加载 PNG，精灵表按帧切出子纹理。
//
// 所有权约定：
// - 通过 Assets.load 得到的纹理属于 Pixi 的全局缓存，同一个 URL 在多个场景之间共享。
//   这里按 URL 做引用计数：只有最后一个使用者销毁时才调用 Assets.unload 真正释放。
// - 帧子纹理（new Texture({ source, frame })）是本场景私有的，销毁时只释放自己
//   （destroy(false)），不碰共享的 source。

import { Assets, Rectangle, Texture } from "pixi.js";
import type { Atlas } from "./atlasTypes";
import atlasJson from "./assets/atlas.json";

const urls = import.meta.glob("./assets/*.png", {
  eager: true,
  query: "?url",
  import: "default"
}) as Readonly<Record<string, string>>;

function urlOf(file: string): string | null {
  return urls["./assets/" + file] ?? null;
}

export type ScaleMode = "nearest" | "linear";

/** 全局缓存里每个 URL 的使用者数量。 */
const referenceCounts = new Map<string, number>();
/** 正在加载中的 URL 数量：还有人在加载时不能释放，否则刚拿到的纹理会被销毁。 */
const pendingLoads = new Map<string, number>();
/** 引用计数归零、但当时还有加载在途的 URL：等加载结束后再释放。 */
const deferredUnloads = new Set<string>();
/** 已经报告过的问题：同一个键只打印一次，避免每帧刷屏。 */
const reported = new Set<string>();

/** 报告一次资源问题，键里带上资源名，方便直接定位。 */
export function reportAssetIssue(kind: string, name: string, detail?: unknown): void {
  const key = kind + "｜" + name;
  if (reported.has(key)) {
    return;
  }
  reported.add(key);
  if (detail === undefined) {
    console.error("[像素资源] " + kind + "：" + name);
  } else {
    console.error("[像素资源] " + kind + "：" + name, detail);
  }
}

export interface SceneAssets {
  readonly atlas: Atlas;
  /** 单张精灵的纹理；没有这个键或加载失败时返回 null。 */
  sprite(key: string): Texture | null;
  /** 精灵表里某一帧的纹理。 */
  frame(sheetKey: string, frameName: string): Texture | null;
  /** 某一帧的建议停留时间（毫秒）。 */
  frameMs(sheetKey: string, frameName: string): number;
  hasFrame(sheetKey: string, frameName: string): boolean;
  /** 加载失败的精灵键与精灵表键。 */
  missingKeys(): readonly string[];
  /** 切换缩放过滤方式。 */
  setScaleMode(mode: ScaleMode): void;
  destroy(): void;
}

/** 资源清单（生成器写出的 atlas.json）。 */
export function sceneAtlas(): Atlas {
  return atlasJson as unknown as Atlas;
}

function unloadNow(url: string): void {
  void Assets.unload(url).catch((error: unknown) => {
    reportAssetIssue("释放失败", url, error);
  });
}

/** 归还一个 URL 的使用权；没有别的使用者、也没有人在加载时才真正从全局缓存里释放。 */
function releaseUrl(url: string): void {
  const next = (referenceCounts.get(url) ?? 1) - 1;
  if (next > 0) {
    referenceCounts.set(url, next);
    return;
  }
  referenceCounts.delete(url);
  if ((pendingLoads.get(url) ?? 0) > 0) {
    deferredUnloads.add(url);
    return;
  }
  unloadNow(url);
}

/** 一次加载结束：有人接手就不释放，没有人接手才补上延后的释放。 */
function settleLoad(url: string): void {
  const remaining = (pendingLoads.get(url) ?? 1) - 1;
  if (remaining > 0) {
    pendingLoads.set(url, remaining);
    return;
  }
  pendingLoads.delete(url);
  if (!deferredUnloads.has(url)) {
    return;
  }
  deferredUnloads.delete(url);
  if ((referenceCounts.get(url) ?? 0) === 0) {
    unloadNow(url);
  }
}

export async function loadSceneAssets(
  spriteKeys: Iterable<string>,
  sheetKeys: Iterable<string>
): Promise<SceneAssets> {
  const atlas = atlasJson as unknown as Atlas;
  const textures = new Map<string, Texture>();
  const frames = new Map<string, Texture>();
  const ownedUrls: string[] = [];
  const missing = new Set<string>();
  const pending: Promise<void>[] = [];
  let destroyed = false;

  const load = (key: string, file: string): void => {
    if (textures.has(key) || missing.has(key)) {
      return;
    }
    const url = urlOf(file);
    if (url === null) {
      missing.add(key);
      reportAssetIssue("找不到资源文件", key + "（" + file + "）");
      return;
    }
    pendingLoads.set(url, (pendingLoads.get(url) ?? 0) + 1);
    pending.push(
      Assets.load<Texture>(url).then(
        (texture) => {
          textures.set(key, texture);
          ownedUrls.push(url);
          referenceCounts.set(url, (referenceCounts.get(url) ?? 0) + 1);
          settleLoad(url);
        },
        (error: unknown) => {
          missing.add(key);
          reportAssetIssue("加载失败", key + "（" + file + "）", error);
          settleLoad(url);
        }
      )
    );
  };

  for (const key of new Set(spriteKeys)) {
    const meta = atlas.sprites[key];
    if (meta) {
      load(key, meta.file);
    } else {
      missing.add(key);
      reportAssetIssue("清单里没有这个精灵", key);
    }
  }
  for (const key of new Set(sheetKeys)) {
    const meta = atlas.sheets[key];
    if (meta) {
      load(key, meta.file);
    } else {
      missing.add(key);
      reportAssetIssue("清单里没有这个精灵表", key);
    }
  }
  await Promise.all(pending);

  let scaleMode: ScaleMode = "nearest";
  const applyScaleMode = (): void => {
    const seen = new Set<number>();
    for (const texture of textures.values()) {
      const source = texture.source;
      if (seen.has(source.uid)) {
        continue;
      }
      seen.add(source.uid);
      source.scaleMode = scaleMode;
      source.update();
    }
  };
  applyScaleMode();

  return {
    atlas,
    sprite(key) {
      return textures.get(key) ?? null;
    },
    frame(sheetKey, frameName) {
      const base = textures.get(sheetKey);
      const meta = atlas.sheets[sheetKey]?.frames[frameName];
      if (!base || !meta) {
        return null;
      }
      const cacheKey = sheetKey + "#" + frameName;
      let texture = frames.get(cacheKey);
      if (!texture) {
        texture = new Texture({
          source: base.source,
          frame: new Rectangle(meta.x, meta.y, meta.w, meta.h)
        });
        frames.set(cacheKey, texture);
      }
      return texture;
    },
    frameMs(sheetKey, frameName) {
      return atlas.sheets[sheetKey]?.frames[frameName]?.ms ?? 500;
    },
    hasFrame(sheetKey, frameName) {
      return atlas.sheets[sheetKey]?.frames[frameName] !== undefined;
    },
    missingKeys() {
      return [...missing];
    },
    setScaleMode(mode) {
      if (mode === scaleMode) {
        return;
      }
      scaleMode = mode;
      applyScaleMode();
    },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      // 先释放本场景私有的帧子纹理（不动共享 source）。
      for (const texture of frames.values()) {
        texture.destroy(false);
      }
      frames.clear();
      textures.clear();
      // 再按引用计数归还全局缓存里的纹理：还有别的场景在用就留着。
      for (const url of ownedUrls) {
        releaseUrl(url);
      }
      ownedUrls.length = 0;
    }
  };
}
