// 运行时与离线生成器共用的资源清单类型。
// 实际数据由 tools/build-assets.cts 生成到 assets/atlas.json。

export type SpriteKind =
  | "floor"
  | "floor-edge"
  | "wall-tile"
  | "wall"
  | "furniture"
  | "decal"
  | "fx"
  | "shadow"
  | "icon"
  | "portrait";

export interface SpriteMeta {
  /** assets 目录下的文件名。 */
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly kind: SpriteKind;
  /** 占地（格）：旋转 0 时的宽与深。 */
  readonly footprint?: readonly [number, number];
  /** 物体高度（像素），用于名牌和遮挡。 */
  readonly tall?: number;
  /** 墙面资源的朝向。 */
  readonly wallSide?: "left" | "right";
  /** 可用的旋转变体：旋转角度（字符串）→ 精灵键。 */
  readonly rotations?: Readonly<Record<string, string>>;
  /** 缺少旋转变体时，是否允许用水平镜像代替。 */
  readonly mirror?: boolean;
  /** 投影精灵的键。 */
  readonly shadow?: string;
  /** 画布原点（占地中心或墙脚中心）到图片左上角的像素偏移。 */
  readonly origin?: readonly [number, number];
  /** 可以落座或放置东西的表面高度（像素）。 */
  readonly surface?: number;
  /** 家具后半部分（靠背）的精灵键：有人坐在上面时要画在角色之后。 */
  readonly back?: string;
}

export interface SheetFrameMeta {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** 该帧的建议停留时间（毫秒）。 */
  readonly ms: number;
}

export interface SheetMeta {
  readonly file: string;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly frames: Readonly<Record<string, SheetFrameMeta>>;
}

export interface Atlas {
  readonly version: number;
  readonly sprites: Readonly<Record<string, SpriteMeta>>;
  readonly sheets: Readonly<Record<string, SheetMeta>>;
}
