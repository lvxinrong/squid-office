// 木地板与地板断面。

import { FLOOR_VARIANTS } from "../../floorVariants";
import { IsoCanvas, colorOf, mat } from "../iso";
import { mulberry32 } from "../rng";
import type { SpriteDef } from "../registry";

interface Dash {
  readonly row: number;
  readonly x0: number;
  readonly x1: number;
  readonly y: number;
}

function drawFloorTile(c: IsoCanvas, variant: number): void {
  const parity = variant >> 2;
  const tones = [(variant >> 1) & 1, variant & 1];
  // 木板端头的接缝：上半块在奇偶为 0 时落在左缘，下半块正好相反。
  const joints = [parity === 0 ? -16 : 14, parity === 1 ? -16 : 14];
  const rand = mulberry32(variant * 7919 + 17);
  const dashes: Dash[] = [];
  // 木纹只留一两道，避免整片地板显得杂乱。
  for (let row = 0; row < 2; row += 1) {
    const count = rand() < 0.45 ? 1 : 0;
    for (let i = 0; i < count; i += 1) {
      const x0 = -12 + Math.floor(rand() * 22);
      const length = 3 + Math.floor(rand() * 4);
      dashes.push({
        row,
        x0,
        x1: Math.min(15, x0 + length),
        y: 5 + Math.floor(rand() * 4) * 2
      });
    }
  }
  c.plane(0, -16, -16, 16, 16, (x, y) => {
    const row = y < 0 ? 0 : 1;
    const along = y - (row === 0 ? -16 : 0);
    const tone = tones[row] ?? 0;
    const plank = colorOf(mat("oak", 1 + tone));
    const seam = colorOf(mat("oak", 2 + tone));
    if (along < 2) {
      return seam;
    }
    const joint = joints[row] ?? 14;
    if (x >= joint && x < joint + 2) {
      return seam;
    }
    for (const dash of dashes) {
      if (dash.row === row && x >= dash.x0 && x < dash.x1 && along >= dash.y && along < dash.y + 2) {
        return seam;
      }
    }
    return plank;
  });
}

function floorEdgeCanvas(): IsoCanvas {
  return new IsoCanvas(80, 144, 40, 144, 0);
}

export const FLOOR_SPRITES: readonly SpriteDef[] = [
  ...Array.from({ length: FLOOR_VARIANTS }, (_, variant): SpriteDef => ({
    key: "floor-wood-" + variant,
    kind: "floor",
    draw: (c) => {
      drawFloorTile(c, variant);
    }
  })),
  {
    key: "floor-edge-left",
    kind: "floor-edge",
    canvas: floorEdgeCanvas,
    draw: (c) => {
      c.box({
        x0: -16,
        x1: 16,
        y0: 16,
        y1: 16,
        z0: -6,
        z1: 0,
        top: null,
        mat: mat("walnut", 3),
        paint: (_face, _u, v) => (v >= 5 ? colorOf(mat("oak", 3)) : undefined)
      });
    }
  },
  {
    key: "floor-edge-right",
    kind: "floor-edge",
    canvas: floorEdgeCanvas,
    draw: (c) => {
      c.box({
        x0: 16,
        x1: 16,
        y0: -16,
        y1: 16,
        z0: -6,
        z1: 0,
        top: null,
        mat: mat("walnut", 4),
        paint: (_face, _u, v) => (v >= 5 ? colorOf(mat("oak", 4)) : undefined)
      });
    }
  }
];
