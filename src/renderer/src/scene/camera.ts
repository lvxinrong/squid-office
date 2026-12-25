// 相机：把整间办公室完整放进视口。
//
// 像素边缘要清晰，所以理想倍数离整数倍很近时取整数倍（每个美术像素占整数个设备像素）；
// 其余情况按比例连续缩放。这里没有"略小就裁掉两侧"的阈值：
// 办公室的有效内容永远完整可见，缩放也不会在临界宽度上出现大幅跳变。

import type { ViewportSize } from "../../../shared/world";
import type { RoomBounds } from "./bounds";

export type { RoomBounds } from "./bounds";

export interface Camera {
  /** 每个美术像素占多少 CSS 像素。 */
  readonly scale: number;
  /** 世界原点在视口里的位置（CSS 像素）。 */
  readonly x: number;
  readonly y: number;
  /** 是否可以用最近邻采样保持像素边缘清晰。 */
  readonly crisp: boolean;
}

/** 舞台渲染分辨率上限：必须和 officeStageRuntime 的 resolution() 一致，否则设备像素对不齐。 */
const MAX_RESOLUTION = 2;
/** 整数倍比理想倍数小不超过这个比例时取整数倍。 */
const SNAP_TOLERANCE = 0.06;
function resolutionOf(devicePixelRatio: number): number {
  return Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
    ? Math.min(devicePixelRatio, MAX_RESOLUTION)
    : 1;
}

/** 一个轴上，内容两条边能落在的设备像素范围；范围为空说明这个倍数放不下。 */
function axisRange(
  viewportDevice: number,
  near: number,
  far: number,
  deviceScale: number
): { readonly min: number; readonly max: number } {
  return {
    min: Math.ceil(-near * deviceScale - 1e-6),
    max: Math.floor(viewportDevice - far * deviceScale + 1e-6)
  };
}

/** 先居中，再夹到"内容贴边但不越界"的范围内；位置始终落在整数设备像素上。 */
function placeAxis(
  viewportDevice: number,
  near: number,
  far: number,
  deviceScale: number,
  dpr: number
): number {
  const { min, max } = axisRange(viewportDevice, near, far, deviceScale);
  const centered = Math.round((viewportDevice - (far - near) * deviceScale) / 2 - near * deviceScale);
  const device = min <= max ? Math.min(Math.max(centered, min), max) : centered;
  return device / dpr;
}

export function fitCamera(
  viewport: ViewportSize,
  bounds: RoomBounds,
  devicePixelRatio: number
): Camera {
  const dpr = resolutionOf(devicePixelRatio);
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const viewportWidth = Math.max(1, viewport.width);
  const viewportHeight = Math.max(1, viewport.height);
  const viewportDeviceX = viewportWidth * dpr;
  const viewportDeviceY = viewportHeight * dpr;

  const fit = Math.min(viewportWidth / width, viewportHeight / height);
  const ideal = fit * dpr;

  let deviceScale = ideal;
  if (ideal >= 1) {
    const snapped = Math.floor(ideal + 1e-6);
    if (snapped >= 1 && (ideal - snapped) / ideal <= SNAP_TOLERANCE) {
      deviceScale = snapped;
    }
  }

  // 内容刚好铺满视口时，两条边不一定都能落在整数设备像素上。
  // 倍数越小，内容两条边之间的空隙越大，一旦放得下就一直放得下，
  // 所以用二分找出"仍然放得下"的最大倍数：既不裁切，又保持设备像素对齐。
  // 整数倍时两条边本来就落在整数设备像素上，不会被收小。
  const fits = (scale: number): boolean => {
    const x = axisRange(viewportDeviceX, bounds.left, bounds.right, scale);
    const y = axisRange(viewportDeviceY, bounds.top, bounds.bottom, scale);
    return x.min <= x.max && y.min <= y.max;
  };
  if (!fits(deviceScale)) {
    let low = 0;
    let high = deviceScale;
    for (let step = 0; step < 48; step += 1) {
      const middle = (low + high) / 2;
      if (fits(middle)) {
        low = middle;
      } else {
        high = middle;
      }
    }
    if (low > 0) {
      deviceScale = low;
    }
  }

  return {
    scale: deviceScale / dpr,
    x: placeAxis(viewportDeviceX, bounds.left, bounds.right, deviceScale, dpr),
    y: placeAxis(viewportDeviceY, bounds.top, bounds.bottom, deviceScale, dpr),
    // 缩到 1 个设备像素以下时最近邻会丢像素，改用线性过滤。
    crisp: deviceScale >= 1
  };
}
