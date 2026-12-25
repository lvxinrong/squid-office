// 静态房间：地板、墙、墙面挂件、贴花、家具影子和家具本体。
// 家具和角色共用一个按深度排序的容器，角色才能正确地被桌子挡住或挡住桌子。
//
// 地板、墙、墙面挂件、贴花和家具影子是永不变化的静态层。相机按分数倍缩放时，
// 每个精灵各自对齐设备像素会让相邻精灵错开一个设备像素，在共享斜边处留下黑缝；
// 所以静态层先画进一张画布，再作为一张纹理贴上去，从根上消除接缝。

import { CanvasSource, Container, Sprite, Texture } from "pixi.js";
import type { OfficeMap } from "../../../shared/world";
import { reportAssetIssue, type ScaleMode, type SceneAssets } from "./assets";
import type { Atlas } from "./atlasTypes";
import { roomBounds, type RoomBounds } from "./bounds";
import { decorFor } from "./decor";
import { acquirePlaceholderTexture, releasePlaceholderTexture } from "./placeholder";
import {
  resolveFloor,
  resolvePlacement,
  visualAnchor,
  type ResolvedPlacement
} from "./placement";
import { project } from "./project";

export { roomBounds } from "./bounds";
export type { RoomBounds } from "./bounds";

const WALL_KEYS: readonly string[] = ["wall-left", "wall-right", "wall-left-end", "wall-right-end"];
const EDGE_KEYS: readonly string[] = ["floor-edge-left", "floor-edge-right"];

/** 同一深度时的绘制顺序：墙上的先画，贴花其次，家具最后。 */
const LAYER_RANK: Readonly<Record<ResolvedPlacement["layer"], number>> = {
  wall: 0,
  decal: 1,
  object: 2
};

/** 深度排序：只依赖摆放数据本身（深度、图层、标识），不依赖数组顺序。 */
function comparePlacements(a: ResolvedPlacement, b: ResolvedPlacement): number {
  if (a.depth !== b.depth) {
    return a.depth - b.depth;
  }
  const rank = LAYER_RANK[a.layer] - LAYER_RANK[b.layer];
  if (rank !== 0) {
    return rank;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 世界地图的家具加上场景层的装饰预设。 */
export function placementsOf(map: OfficeMap, atlas: Atlas): ResolvedPlacement[] {
  return [...map.furniture, ...decorFor(map)].map((placement) => resolvePlacement(placement, atlas));
}

/** 画这间房需要的全部精灵键。 */
export function requiredSpriteKeys(map: OfficeMap, atlas: Atlas): string[] {
  const keys = new Set<string>([...WALL_KEYS, ...EDGE_KEYS]);
  for (const tile of resolveFloor(map, atlas)) {
    keys.add(tile.spriteKey);
  }
  for (const placement of placementsOf(map, atlas)) {
    keys.add(placement.spriteKey);
    if (placement.shadowKey !== null) {
      keys.add(placement.shadowKey);
    }
    if (placement.backKey !== null) {
      keys.add(placement.backKey);
    }
    if (isRightWallWindow(placement)) {
      keys.add("fx-window-light");
    }
  }
  return [...keys];
}

function isRightWallWindow(placement: ResolvedPlacement): boolean {
  return (
    placement.layer === "wall" &&
    placement.wall === "right" &&
    placement.spriteKey.startsWith("window")
  );
}

function isDrawable(resource: unknown): resource is CanvasImageSource {
  return (
    (typeof HTMLImageElement !== "undefined" && resource instanceof HTMLImageElement) ||
    (typeof ImageBitmap !== "undefined" && resource instanceof ImageBitmap) ||
    (typeof HTMLCanvasElement !== "undefined" && resource instanceof HTMLCanvasElement)
  );
}

/** 把几层静态精灵按场景坐标画进一张画布，返回一张私有纹理；画不了时返回 null。 */
function flattenLayers(layers: readonly Container[], bounds: RoomBounds): Texture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const width = Math.round(bounds.right - bounds.left);
  const height = Math.round(bounds.bottom - bounds.top);
  if (width <= 0 || height <= 0) {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    return null;
  }
  context.translate(-bounds.left, -bounds.top);
  for (const layer of layers) {
    for (const child of layer.children) {
      if (!(child instanceof Sprite) || !child.visible) {
        continue;
      }
      const resource = child.texture.source.resource;
      if (!isDrawable(resource)) {
        return null;
      }
      const texture = child.texture;
      context.save();
      context.globalAlpha = child.alpha;
      context.translate(child.x, child.y);
      if (child.scale.x < 0) {
        context.scale(-1, 1);
      }
      context.drawImage(resource, -child.anchor.x * texture.width, -child.anchor.y * texture.height);
      context.restore();
    }
  }
  return new Texture({ source: new CanvasSource({ resource: canvas, scaleMode: "nearest" }) });
}

export interface Room {
  /** 世界容器：地板、墙、家具、角色都在里面，由相机整体缩放和平移。 */
  readonly root: Container;
  /** 家具与角色，按深度排序。 */
  readonly objects: Container;
  /** 角色的影子和选中光圈，画在家具之下。 */
  readonly actorShadows: Container;
  /** 头顶的状态气泡。 */
  readonly overlay: Container;
  readonly bounds: RoomBounds;
  /** 格子键（"x,y"）到可落座表面高度的映射。 */
  readonly surfaces: ReadonlyMap<string, number>;
  /** 格子键到该格家具深度的映射。 */
  readonly depthByTile: ReadonlyMap<string, number>;
  /** 切换静态层的采样方式。 */
  setScaleMode(mode: ScaleMode): void;
  destroy(): void;
}

interface SpriteOptions {
  readonly mirror?: boolean;
  /** 资源缺失时是否用占位代替；影子这类可有可无的精灵直接跳过。 */
  readonly placeholder?: boolean;
  /** 清单里没有这个精灵时的占位尺寸与锚点。 */
  readonly fallback?: { readonly width: number; readonly height: number; readonly originX: number; readonly originY: number };
}

export function buildRoom(map: OfficeMap, assets: SceneAssets): Room {
  const atlas = assets.atlas;
  const bounds = roomBounds(map);
  const root = new Container();
  const walls = new Container();
  const wallItems = new Container();
  const floor = new Container();
  const decals = new Container();
  const furnitureShadows = new Container();
  const actorShadows = new Container();
  const objects = new Container();
  const overlay = new Container();
  objects.sortableChildren = true;
  overlay.sortableChildren = true;

  const placeholders: Texture[] = [];

  const makeSprite = (
    key: string,
    gridX: number,
    gridY: number,
    options: SpriteOptions = {}
  ): Sprite | null => {
    const point = project(gridX, gridY);
    const meta = atlas.sprites[key];
    const texture = assets.sprite(key);
    if (meta && texture) {
      const sprite = new Sprite(texture);
      const origin = meta.origin ?? [meta.width / 2, meta.height];
      sprite.anchor.set(origin[0] / meta.width, origin[1] / meta.height);
      sprite.position.set(point.x, point.y);
      if (options.mirror === true) {
        sprite.scale.x = -1;
      }
      return sprite;
    }

    const reason = meta ? "精灵纹理不可用" : "清单里没有这个精灵";
    if (options.placeholder === false) {
      reportAssetIssue(reason, key);
      return null;
    }
    reportAssetIssue(reason + "，改用占位", key);
    const width = meta?.width ?? options.fallback?.width ?? 32;
    const height = meta?.height ?? options.fallback?.height ?? 32;
    const originX = meta?.origin?.[0] ?? options.fallback?.originX ?? width / 2;
    const originY = meta?.origin?.[1] ?? options.fallback?.originY ?? height;
    const placeholder = acquirePlaceholderTexture(width, height);
    placeholders.push(placeholder);
    const sprite = new Sprite(placeholder);
    sprite.anchor.set(originX / width, originY / height);
    sprite.position.set(point.x, point.y);
    return sprite;
  };

  const add = (
    layer: Container,
    key: string,
    gridX: number,
    gridY: number,
    options: SpriteOptions = {}
  ): void => {
    const sprite = makeSprite(key, gridX, gridY, options);
    if (sprite) {
      layer.addChild(sprite);
    }
  };

  /** 首选键不可用时退到备用键：比如某个地砖变体缺失就退回基础地砖。 */
  const usable = (key: string, fallbacks: readonly string[]): string => {
    if (atlas.sprites[key] !== undefined && assets.sprite(key) !== null) {
      return key;
    }
    for (const fallback of fallbacks) {
      if (atlas.sprites[fallback] !== undefined && assets.sprite(fallback) !== null) {
        reportAssetIssue("改用备用精灵", key + " → " + fallback);
        return fallback;
      }
    }
    return key;
  };

  const tileFallback = { width: 64, height: 32, originX: 32, originY: 16 };

  // 墙：左墙沿 y 方向铺，右墙沿 x 方向铺。
  for (let j = 0; j < map.rows; j += 1) {
    add(walls, "wall-left", -0.5, j, { fallback: { width: 32, height: 128, originX: 16, originY: 128 } });
  }
  for (let i = 0; i < map.columns; i += 1) {
    add(walls, "wall-right", i, -0.5, { fallback: { width: 32, height: 128, originX: 16, originY: 128 } });
  }
  add(walls, "wall-left-end", -0.5, map.rows - 0.5, { fallback: { width: 64, height: 128, originX: 32, originY: 128 } });
  add(walls, "wall-right-end", map.columns - 0.5, -0.5, { fallback: { width: 64, height: 128, originX: 32, originY: 128 } });

  // 地板与朝向镜头的一圈地板边缘。
  for (const tile of resolveFloor(map, atlas)) {
    const key = usable(tile.spriteKey, [map.floorAssetKey]);
    add(floor, key, tile.tileX, tile.tileY, { fallback: tileFallback });
  }
  for (let i = 0; i < map.columns; i += 1) {
    add(floor, "floor-edge-left", i, map.rows - 1, { fallback: tileFallback });
  }
  for (let j = 0; j < map.rows; j += 1) {
    add(floor, "floor-edge-right", map.columns - 1, j, { fallback: tileFallback });
  }

  // 家具按稳定顺序排好，深度相同的靠标识决胜，和数组顺序无关。
  const placements = placementsOf(map, atlas).sort(comparePlacements);
  const surfaces = new Map<string, number>();
  const depthByTile = new Map<string, number>();

  placements.forEach((placement, order) => {
    // 画面锚点：工位椅子朝桌子收拢，逻辑格不变。
    const { x: gridX, y: gridY } = visualAnchor(placement);
    const footprintWidth = placement.tileX1 - placement.tileX0 + 1;
    const footprintDepth = placement.tileY1 - placement.tileY0 + 1;
    const objectFallback = {
      width: (footprintWidth + footprintDepth) * 32,
      height: (footprintWidth + footprintDepth) * 16 + 24,
      originX: ((footprintWidth + footprintDepth) * 32) / 2,
      originY: (footprintWidth + footprintDepth) * 16
    };

    if (placement.layer === "wall") {
      add(wallItems, placement.spriteKey, gridX, gridY, { mirror: placement.mirror });
      if (isRightWallWindow(placement)) {
        add(decals, "fx-window-light", gridX, gridY, { placeholder: false });
      }
      return;
    }
    if (placement.layer === "decal") {
      add(decals, placement.spriteKey, gridX, gridY, { mirror: placement.mirror });
      return;
    }
    if (placement.shadowKey !== null) {
      add(furnitureShadows, placement.shadowKey, gridX, gridY, {
        mirror: placement.mirror,
        placeholder: false
      });
    }
    const sprite = makeSprite(placement.spriteKey, gridX, gridY, {
      mirror: placement.mirror,
      fallback: objectFallback
    });
    if (sprite) {
      sprite.zIndex = Math.round(placement.depth * 1000) + order;
      objects.addChild(sprite);
    }
    if (placement.backKey !== null) {
      const back = makeSprite(placement.backKey, gridX, gridY, {
        mirror: placement.mirror,
        fallback: objectFallback
      });
      if (back) {
        // 靠背在坐在上面的人之后：深度略大于椅子，小于前一格的人。
        back.zIndex = Math.round(placement.depth * 1000) + 750 + order;
        objects.addChild(back);
      }
    }

    const surface = atlas.sprites[placement.spriteKey]?.surface;
    for (let ty = placement.tileY0; ty <= placement.tileY1; ty += 1) {
      for (let tx = placement.tileX0; tx <= placement.tileX1; tx += 1) {
        const key = tx + "," + ty;
        if (surface !== undefined) {
          surfaces.set(key, Math.max(surfaces.get(key) ?? 0, surface));
        }
        depthByTile.set(key, Math.max(depthByTile.get(key) ?? 0, placement.depth));
      }
    }
  });

  // 静态层合成一张纹理；合成不了（例如没有画布）就退回分层绘制。
  const staticLayers = [walls, wallItems, floor, decals, furnitureShadows];
  const composite = flattenLayers(staticLayers, bounds);
  let staticRoot: Container;
  if (composite) {
    for (const layer of staticLayers) {
      layer.destroy({ children: true });
    }
    const sprite = new Sprite(composite);
    sprite.position.set(bounds.left, bounds.top);
    staticRoot = sprite;
  } else {
    staticRoot = new Container();
    for (const layer of staticLayers) {
      staticRoot.addChild(layer);
    }
  }
  root.addChild(staticRoot, actorShadows, objects, overlay);

  return {
    root,
    objects,
    actorShadows,
    overlay,
    bounds,
    surfaces,
    depthByTile,
    setScaleMode(mode) {
      if (!composite) {
        return;
      }
      const source = composite.source;
      if (source.scaleMode === mode) {
        return;
      }
      source.scaleMode = mode;
      source.update();
    },
    destroy() {
      root.destroy({ children: true });
      if (composite) {
        // 合成纹理是本场景私有的：连同画布一起释放。
        composite.destroy(true);
      }
      for (const texture of placeholders) {
        releasePlaceholderTexture(texture);
      }
      placeholders.length = 0;
    }
  };
}
