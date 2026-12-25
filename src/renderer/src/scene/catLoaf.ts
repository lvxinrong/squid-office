// 猫趴键盘那一帧（面包坐）的版面。
// 美术生成器按这里的版面盖章，场景测试按同一份版面核对猫与键盘、显示器、双手的遮挡关系，
// 两边不会各写一份像素偏移。

/** 猫精灵的画框与锚点：32×32，锚点在底边中点。 */
export const LOAF_FRAME = { width: 32, height: 32, anchorX: 16, anchorY: 32 } as const;

/** 身体：17×8。 */
export const LOAF_BODY = { x: 8, y: 23, width: 17, height: 8 } as const;

/** 头：11×10，压在身体左上方。 */
export const LOAF_HEAD = { x: 5, y: 18, width: 11, height: 10 } as const;

/** 尾巴：4×5，贴着身体右侧。 */
export const LOAF_TAIL = { x: 24, y: 25, width: 4, height: 5 } as const;

/** 描边在整帧墨迹外再占 1 像素。 */
export const LOAF_OUTLINE = 1;

export interface ScreenBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface LoafBoxes {
  readonly head: ScreenBox;
  readonly body: ScreenBox;
  readonly tail: ScreenBox;
}

function boxAt(anchorX: number, anchorY: number, part: { x: number; y: number; width: number; height: number }): ScreenBox {
  const left = anchorX - LOAF_FRAME.anchorX + part.x;
  const top = anchorY - LOAF_FRAME.anchorY + part.y;
  return {
    x0: left - LOAF_OUTLINE,
    y0: top - LOAF_OUTLINE,
    x1: left + part.width - 1 + LOAF_OUTLINE,
    y1: top + part.height - 1 + LOAF_OUTLINE
  };
}

/** 锚点（屏幕坐标）处三个部件的墨迹范围，含描边。 */
export function loafBoxesAt(anchorX: number, anchorY: number): LoafBoxes {
  return {
    head: boxAt(anchorX, anchorY, LOAF_HEAD),
    body: boxAt(anchorX, anchorY, LOAF_BODY),
    tail: boxAt(anchorX, anchorY, LOAF_TAIL)
  };
}
