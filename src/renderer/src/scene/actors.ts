// 角色视图：员工和猫。负责选帧、定位、深度，以及头顶的选中名牌和状态气泡。

import { Container, Graphics, Sprite, Text, TextStyle, type Texture } from "pixi.js";
import type {
  CatSnapshot,
  EmployeeId,
  EmployeeSnapshot,
  FurniturePlacement,
  IsoDirection,
  OfficeMap
} from "../../../shared/world";
import { isoDirectionFromDelta } from "../world/coordinates";
import { CAT_LAYOUT, WORKSTATIONS } from "../world/layout";
import { reportAssetIssue, type SceneAssets } from "./assets";
import { CAT_ON_FURNITURE_DEPTH, catKeyboardAnchor } from "./keyboard";
import { CHAIR_PULL } from "./placement";
import { acquirePlaceholderTexture, releasePlaceholderTexture } from "./placeholder";
import { project } from "./project";
import type { Room } from "./room";
import { EMPLOYEE_HEAD_TOP, STATUS_BUBBLE_BOB, STATUS_BUBBLE_GAP } from "./statusBubble";

const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
const TAG_FILL = 0xf5ead3;
const TAG_BACKGROUND = 0x1f1b18;
const TAG_BORDER = 0x4b4038;

/** 深度排序里，同一格上的人总是画在家具之后。 */
const ACTOR_BIAS = 500;
/** 坐姿时人和椅子一起朝桌子收拢（格），手才够得着键盘。 */
const SEAT_OFFSET = -CHAIR_PULL;

// ---- 帧动画 ----

const DIRECTIONS: readonly string[] = ["sw", "se", "ne", "nw"];

/** 帧缺失时回退到的姿势：员工回到待机，猫回到站立。 */
function idlePoseOf(sheetKey: string): string {
  return sheetKey === "cat" ? "stand" : "idle";
}

/** 把一组帧名换成同方向的待机姿势帧名。 */
function idleFramesOf(sheetKey: string, names: readonly string[]): string[] {
  const pose = idlePoseOf(sheetKey);
  const count = sheetKey === "cat" ? 1 : 2;
  const frames: string[] = [];
  for (const name of names) {
    const parts = name.split("-");
    const direction = parts[parts.length - 1] ?? "";
    const directional = DIRECTIONS.includes(direction);
    for (let i = 0; i < count; i += 1) {
      frames.push(directional ? pose + "-" + i + "-" + direction : pose + "-" + i + "-sw");
    }
  }
  return [...new Set(frames)];
}

/** 一张精灵表上的循环动画。 */
class ActorSprite {
  readonly sprite: Sprite;
  private readonly assets: SceneAssets;
  private readonly sheetKey: string;
  private names: readonly string[] = [];
  private key = "";
  private index = 0;
  private elapsed = 0;
  private placeholder: Texture | null = null;

  constructor(assets: SceneAssets, sheetKey: string) {
    this.assets = assets;
    this.sheetKey = sheetKey;
    this.sprite = new Sprite();
    this.sprite.anchor.set(0.5, 1);
    this.sprite.visible = false;
  }

  /** 切换动画；帧序列没变时保持当前进度。 */
  setFrames(names: readonly string[]): void {
    const key = names.join("|");
    if (key === this.key) {
      return;
    }
    this.key = key;
    this.names = this.resolve(names);
    this.index = 0;
    this.elapsed = 0;
    this.show();
  }

  /**
   * 把想要的帧名换成真正存在的帧名。
   * 缺一部分就跳过缺的；全缺就回退到同方向的待机姿势，再不行用表里的任意一帧。
   */
  private resolve(names: readonly string[]): readonly string[] {
    const usable = names.filter((name) => this.assets.hasFrame(this.sheetKey, name));
    if (usable.length === names.length) {
      return names;
    }
    const absent = names.filter((name) => !usable.includes(name));
    if (usable.length > 0) {
      reportAssetIssue("缺少动画帧，已跳过", this.sheetKey + "：" + absent.join("、"));
      return usable;
    }
    const idle = idleFramesOf(this.sheetKey, names).filter((name) =>
      this.assets.hasFrame(this.sheetKey, name)
    );
    if (idle.length > 0) {
      reportAssetIssue(
        "缺少动画帧，已回退到待机姿势",
        this.sheetKey + "：" + names.join("、") + " → " + (idle[0] ?? "")
      );
      return idle;
    }
    const any = this.anyFrame();
    reportAssetIssue(
      "缺少动画帧",
      this.sheetKey + "：" + names.join("、") + (any === null ? "（精灵表不可用）" : " → " + any)
    );
    return any === null ? [] : [any];
  }

  private anyFrame(): string | null {
    const frames = this.assets.atlas.sheets[this.sheetKey]?.frames;
    if (!frames) {
      return null;
    }
    return Object.keys(frames)[0] ?? null;
  }

  tick(deltaMs: number): void {
    if (this.names.length === 0) {
      return;
    }
    this.elapsed += deltaMs;
    for (let guard = 0; guard < 16; guard += 1) {
      const current = this.names[this.index];
      if (current === undefined) {
        return;
      }
      const ms = Math.max(1, this.assets.frameMs(this.sheetKey, current));
      if (this.elapsed < ms) {
        return;
      }
      this.elapsed -= ms;
      this.index = (this.index + 1) % this.names.length;
      this.show();
    }
  }

  private show(): void {
    const name = this.names[this.index];
    if (name === undefined) {
      this.sprite.visible = false;
      return;
    }
    const texture = this.assets.frame(this.sheetKey, name);
    if (texture) {
      this.sprite.texture = texture;
      this.sprite.visible = true;
      return;
    }
    // 清单里有这一帧，但精灵表没加载出来：换成占位，至少看得出这里有人。
    reportAssetIssue("动画帧纹理不可用，改用占位", this.sheetKey + "：" + name);
    if (!this.placeholder) {
      this.placeholder = acquirePlaceholderTexture(32, 48);
    }
    this.sprite.texture = this.placeholder;
    this.sprite.visible = true;
  }

  destroy(): void {
    if (this.placeholder) {
      releasePlaceholderTexture(this.placeholder);
      this.placeholder = null;
    }
    this.sprite.visible = false;
  }
}

// ---- 名牌 ----

/** 选中或悬停时显示在头顶的名字。 */
class NameTag {
  readonly container = new Container();
  private readonly background = new Graphics();
  private readonly label = new Text({
    text: "",
    style: new TextStyle({ fontFamily: FONT_FAMILY, fontSize: 12, fill: TAG_FILL })
  });

  constructor() {
    this.container.addChild(this.background, this.label);
    this.container.visible = false;
  }

  setText(text: string): void {
    if (this.label.text === text) {
      return;
    }
    this.label.text = text;
    const width = this.label.width;
    const height = this.label.height;
    this.background.clear();
    this.background
      .roundRect(-width / 2 - 8, -height - 8, width + 16, height + 10, 5)
      .fill({ color: TAG_BACKGROUND, alpha: 0.92 })
      .stroke({ width: 1, color: TAG_BORDER });
    this.label.position.set(-width / 2, -height - 5);
  }
}

// ---- 员工 ----

export interface ActorCallbacks {
  readonly onSelectEmployee: (id: EmployeeId) => void;
  readonly onHoverEmployee: (id: EmployeeId | null) => void;
}

interface Pose {
  readonly name: string;
  readonly count: number;
  readonly seated: boolean;
}

function employeePose(employee: EmployeeSnapshot, seated: boolean): Pose {
  switch (employee.activity) {
    case "walking":
      return { name: "walk", count: 4, seated: false };
    case "working":
      return seated ? { name: "type", count: 2, seated: true } : { name: "idle", count: 2, seated: false };
    case "waiting":
      return { name: "wait", count: 2, seated };
    case "unknown":
      return { name: "unknown", count: 2, seated: false };
    default:
      return seated ? { name: "sit", count: 1, seated: true } : { name: "idle", count: 2, seated: false };
  }
}

function makeCenteredSprite(assets: SceneAssets, key: string): Sprite | null {
  const texture = assets.sprite(key);
  const meta = assets.atlas.sprites[key];
  if (!texture || !meta) {
    reportAssetIssue(meta ? "精灵纹理不可用" : "清单里没有这个精灵", key);
    return null;
  }
  const sprite = new Sprite(texture);
  const origin = meta.origin ?? [meta.width / 2, meta.height];
  sprite.anchor.set(origin[0] / meta.width, origin[1] / meta.height);
  sprite.visible = false;
  return sprite;
}

export class EmployeeView {
  readonly tag = new NameTag();
  private readonly actor: ActorSprite;
  private readonly shadow: Sprite | null;
  private readonly ring: Sprite | null;
  private readonly waitingBubble: Sprite | null;
  private readonly unknownBubble: Sprite | null;
  private headX = 0;
  private headY = 0;
  private selected = false;

  constructor(
    assets: SceneAssets,
    room: Room,
    readonly id: EmployeeId,
    callbacks: ActorCallbacks
  ) {
    this.actor = new ActorSprite(assets, "employee-" + id);
    this.shadow = makeCenteredSprite(assets, "shadow-actor");
    this.ring = makeCenteredSprite(assets, "fx-select-ring");
    this.waitingBubble = makeCenteredSprite(assets, "icon-waiting");
    this.unknownBubble = makeCenteredSprite(assets, "icon-unknown");

    const sprite = this.actor.sprite;
    sprite.eventMode = "static";
    sprite.cursor = "pointer";
    sprite.on("pointertap", () => {
      callbacks.onSelectEmployee(id);
    });
    sprite.on("pointerover", () => {
      callbacks.onHoverEmployee(id);
    });
    sprite.on("pointerout", () => {
      callbacks.onHoverEmployee(null);
    });

    room.objects.addChild(sprite);
    for (const extra of [this.shadow, this.ring]) {
      if (extra) {
        room.actorShadows.addChild(extra);
      }
    }
    for (const bubble of [this.waitingBubble, this.unknownBubble]) {
      if (bubble) {
        bubble.anchor.set(0.5, 1);
        bubble.zIndex = 1;
        room.overlay.addChild(bubble);
      }
    }
    this.tag.container.zIndex = 2;
    room.overlay.addChild(this.tag.container);
  }

  apply(employee: EmployeeSnapshot, selected: boolean, hovered: boolean): void {
    const station = WORKSTATIONS[employee.id];
    const seated =
      employee.activity !== "walking" &&
      employee.tile.x === station.seat.x &&
      employee.tile.y === station.seat.y;
    const pose = employeePose(employee, seated);
    const dir: IsoDirection = seated ? station.facing : employee.facing;
    const names: string[] = [];
    for (let i = 0; i < pose.count; i += 1) {
      names.push(pose.name + "-" + i + "-" + dir);
    }
    this.actor.setFrames(names);

    const gridY = employee.position.y + (seated ? SEAT_OFFSET : 0);
    const point = project(employee.position.x, gridY);
    this.actor.sprite.position.set(point.x, point.y);
    this.actor.sprite.zIndex = Math.round((employee.position.x + gridY) * 1000) + ACTOR_BIAS;

    if (this.shadow) {
      this.shadow.position.set(point.x, point.y);
      this.shadow.visible = this.actor.sprite.visible && !seated;
    }
    if (this.ring) {
      this.ring.position.set(point.x, point.y);
      this.ring.visible = selected;
    }
    this.selected = selected;

    const waiting = employee.activity === "waiting";
    const unknown = employee.activity === "unknown";
    if (this.waitingBubble) {
      this.waitingBubble.visible = waiting;
    }
    if (this.unknownBubble) {
      this.unknownBubble.visible = unknown;
    }

    this.headX = point.x;
    this.headY = point.y - EMPLOYEE_HEAD_TOP;
    this.tag.setText(employee.displayName);
    this.tag.container.visible = selected || hovered;
  }

  /** 名牌用界面分辨率绘制，不随像素场景放大。 */
  setTagScale(scale: number): void {
    this.tag.container.scale.set(1 / scale);
  }

  destroy(): void {
    this.actor.destroy();
  }

  tick(deltaMs: number, clockMs: number): void {
    this.actor.tick(deltaMs);
    const bob = Math.round(Math.sin(clockMs / 260)) * STATUS_BUBBLE_BOB;
    const bubbleY = this.headY - STATUS_BUBBLE_GAP + bob;
    if (this.waitingBubble) {
      this.waitingBubble.position.set(this.headX, bubbleY);
    }
    if (this.unknownBubble) {
      this.unknownBubble.position.set(this.headX, bubbleY);
    }
    const hasBubble =
      (this.waitingBubble?.visible ?? false) || (this.unknownBubble?.visible ?? false);
    this.tag.container.position.set(this.headX, this.headY - (hasBubble ? 20 : 4));
    if (this.ring) {
      this.ring.alpha = this.selected ? 0.72 + 0.28 * Math.sin(clockMs / 320) : 1;
    }
  }
}

// ---- 猫 ----

interface CatPlacement {
  readonly names: readonly string[];
  /** 屏幕像素偏移。 */
  readonly dx: number;
  readonly dy: number;
  readonly zPx: number;
  readonly depth: number;
  /** 覆盖猫的逻辑位置（格）：趴键盘时用键盘上的落点，其余状态不填。 */
  readonly grid?: { readonly x: number; readonly y: number };
}

/** 推东西时猫朝目标挪出的距离（格）。 */
const KNOCK_REACH = 0.3;

/** 吃东西时猫站在碗边，头伸到碗上：按朝向把身体挪到碗的另一侧。 */
const EAT_OFFSET: Readonly<Record<IsoDirection, readonly [number, number]>> = {
  sw: [12, 4],
  se: [-12, 4],
  nw: [12, 6],
  ne: [-12, 6]
};

/** 猫趴键盘时所在的工位：键盘格与猫所在格子一致的那张桌子。 */
function keyboardDeskOf(cat: CatSnapshot, map: OfficeMap): FurniturePlacement | null {
  const station = Object.values(WORKSTATIONS).find(
    (item) => item.keyboard.x === cat.tile.x && item.keyboard.y === cat.tile.y
  );
  if (station === undefined) {
    return null;
  }
  return map.furniture.find((item) => item.id === station.deskId) ?? null;
}

function catPlacement(cat: CatSnapshot, map: OfficeMap, room: Room, moving: boolean): CatPlacement {
  const dir = cat.facing;
  const baseDepth = cat.position.x + cat.position.y;
  const tileKey = cat.tile.x + "," + cat.tile.y;
  const surface = room.surfaces.get(tileKey) ?? 0;
  const furnitureDepth = room.depthByTile.get(tileKey);
  /** 猫在家具上时，画在这件家具之后，并抬到表面高度。 */
  const onFurniture = (): { zPx: number; depth: number } =>
    furnitureDepth === undefined
      ? { zPx: 0, depth: baseDepth }
      : { zPx: surface, depth: furnitureDepth + CAT_ON_FURNITURE_DEPTH };

  switch (cat.state) {
    case "sleeping":
      return { names: ["sleep-0", "sleep-1"], dx: 0, dy: 0, ...onFurniture() };
    case "sitting-on-keyboard": {
      // 落点由键盘几何算出来，和键盘共享同一份锚点，不写死像素偏移。
      const desk = keyboardDeskOf(cat, map);
      const anchor = desk === null ? null : catKeyboardAnchor(desk);
      if (anchor === null) {
        return { names: ["keyboard-0", "keyboard-1"], dx: 0, dy: 0, ...onFurniture() };
      }
      return {
        names: ["keyboard-0", "keyboard-1"],
        dx: 0,
        dy: 0,
        zPx: anchor.zPx,
        depth: onFurniture().depth,
        grid: { x: anchor.x, y: anchor.y }
      };
    }
    case "eating": {
      const [dx, dy] = EAT_OFFSET[dir];
      return { names: [`eat-0-${dir}`, `eat-1-${dir}`], dx, dy, zPx: 0, depth: baseDepth + 0.6 };
    }
    case "watching-agents":
      return { names: [`watch-0-${dir}`, `watch-1-${dir}`], dx: 0, dy: 0, zPx: 0, depth: baseDepth };
    case "ignoring-everyone":
      return { names: [`ignore-0-${dir}`, `ignore-1-${dir}`], dx: 0, dy: 0, zPx: 0, depth: baseDepth };
    case "knocking-things-over": {
      // 朝最近的推倒物伸爪。
      const pushable = CAT_LAYOUT.pushables.find(
        (item) => item.spot.x === cat.tile.x && item.spot.y === cat.tile.y
      );
      const target = map.furniture.find((item) => item.id === pushable?.furnitureId);
      const facing =
        target === undefined
          ? dir
          : (isoDirectionFromDelta(
              target.position.x - cat.tile.x,
              target.position.y - cat.tile.y
            ) ?? dir);
      // 朝目标挪小半格，伸出的爪子才够得着。
      const gx = facing === "se" ? KNOCK_REACH : facing === "nw" ? -KNOCK_REACH : 0;
      const gy = facing === "sw" ? KNOCK_REACH : facing === "ne" ? -KNOCK_REACH : 0;
      return {
        names: [`knock-0-${facing}`, `knock-1-${facing}`],
        dx: Math.round((gx - gy) * 32),
        dy: Math.round((gx + gy) * 16),
        zPx: 0,
        depth: baseDepth
      };
    }
    default:
      return moving
        ? {
            names: [`walk-0-${dir}`, `walk-1-${dir}`, `walk-2-${dir}`, `walk-3-${dir}`],
            dx: 0,
            dy: 0,
            zPx: 0,
            depth: baseDepth
          }
        : { names: [`stand-0-${dir}`], dx: 0, dy: 0, zPx: 0, depth: baseDepth };
  }
}

export class CatView {
  private readonly actor: ActorSprite;
  private readonly shadow: Sprite | null;

  constructor(assets: SceneAssets, room: Room) {
    this.actor = new ActorSprite(assets, "cat");
    this.shadow = makeCenteredSprite(assets, "shadow-cat");
    room.objects.addChild(this.actor.sprite);
    if (this.shadow) {
      room.actorShadows.addChild(this.shadow);
    }
  }

  apply(cat: CatSnapshot, map: OfficeMap, room: Room): void {
    const placement = catPlacement(cat, map, room, cat.target !== null);
    this.actor.setFrames(placement.names);
    const base = placement.grid ?? cat.position;
    const point = project(base.x, base.y, placement.zPx);
    const x = point.x + placement.dx;
    const y = point.y + placement.dy;
    this.actor.sprite.position.set(x, y);
    this.actor.sprite.zIndex = Math.round(placement.depth * 1000) + ACTOR_BIAS;
    if (this.shadow) {
      this.shadow.position.set(x, y);
      this.shadow.visible = this.actor.sprite.visible && placement.zPx === 0;
    }
  }

  tick(deltaMs: number): void {
    this.actor.tick(deltaMs);
  }

  destroy(): void {
    this.actor.destroy();
  }
}
