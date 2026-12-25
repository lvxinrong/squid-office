// 员工头顶状态气泡的版面。
//
// 运行时（actors.ts）按这里的常量摆放气泡，场景测试按同一份常量核对猫趴键盘时
// 不会挡住气泡，两边不会各写一份像素偏移。

/** 员工头顶到脚底的像素数。 */
export const EMPLOYEE_HEAD_TOP = 46;

/** 气泡精灵的尺寸（像素）：tools/art/fx.ts 里画的就是这么大。 */
export const STATUS_BUBBLE_SIZE = { width: 16, height: 16 } as const;

/** 气泡底边中点离头顶的距离（像素），不含上下浮动。 */
export const STATUS_BUBBLE_GAP = 2;

/** 气泡上下浮动的幅度（像素）：实际位置在 -STATUS_BUBBLE_BOB 到 +STATUS_BUBBLE_BOB 之间。 */
export const STATUS_BUBBLE_BOB = 1;

export interface BubbleBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** 头顶（headX, headY）处气泡的墨迹范围：锚点在底边中点。 */
export function statusBubbleBox(headX: number, headY: number, bob = 0): BubbleBox {
  const bottom = headY - STATUS_BUBBLE_GAP + bob;
  return {
    x0: headX - STATUS_BUBBLE_SIZE.width / 2,
    x1: headX + STATUS_BUBBLE_SIZE.width / 2 - 1,
    y0: bottom - STATUS_BUBBLE_SIZE.height + 1,
    y1: bottom
  };
}
