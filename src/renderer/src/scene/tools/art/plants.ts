// 绿植、猫窝、猫碗、地毯和乌贼坐垫。

import { colorOf, mat, type IsoCanvas as Canvas } from "../iso";
import type { SpriteDef } from "../registry";

const LEAF_LIGHT: Readonly<Record<string, number>> = {
  G: colorOf(mat("leaf", 1)),
  g: colorOf(mat("leaf", 2)),
  d: colorOf(mat("leaf", 3))
};

const LEAF_DARK: Readonly<Record<string, number>> = {
  G: colorOf(mat("leaf", 2)),
  g: colorOf(mat("leaf", 3)),
  d: colorOf(mat("leaf", 4))
};

const FIG_LEAF: readonly string[] = [
  "..GGgG..",
  ".GGGggg.",
  "gGGGgggg",
  "gGGggggd",
  ".ggggdd.",
  "..gddd.."
];

const MONSTERA_LEAF: readonly string[] = [
  "..gg.gg...",
  ".gGgggGg..",
  "gGGgggggg.",
  "gGgggGgggd",
  ".gggg.gdd.",
  "..ggg.gd..",
  "...g......"
];

const SNAKE_BLADE: readonly string[] = [
  ".y.",
  "yGg",
  "yGg",
  "yGg",
  "yGg",
  "yGg",
  "yGg",
  "yGg",
  "yGg",
  ".g."
];

function drawFiddleLeaf(c: Canvas): void {
  c.cyl({ cx: 0, cy: 0, r: 7, z0: 0, z1: 12, mat: mat("clay", 2), cap: mat("umber", 4) });
  c.box({ x0: -1, y0: -1, z0: 12, x1: 1, y1: 1, z1: 42, mat: mat("umber", 3) });
  const leaves: readonly (readonly [number, number, boolean])[] = [
    [-3, -24, true],
    [7, -20, false],
    [-10, -16, false],
    [12, -13, true],
    [-4, -14, true],
    [3, -10, false],
    [-12, -6, true],
    [10, -3, false],
    [-5, -2, false],
    [2, 2, true]
  ];
  for (const [dx, dy, light] of leaves) {
    const [sx, sy] = c.local(0, 0, 42);
    c.stamp(
      Math.round(sx) + dx - 4,
      Math.round(sy) + dy - 3,
      FIG_LEAF,
      light ? LEAF_LIGHT : LEAF_DARK,
      dx > 0
    );
  }
}

function drawMonstera(c: Canvas): void {
  c.cyl({ cx: 0, cy: 0, r: 6, z0: 0, z1: 10, mat: mat("paper", 2), cap: mat("umber", 4) });
  const [bx, by] = c.local(0, 0, 10);
  const leaves: readonly (readonly [number, number, boolean])[] = [
    [-2, -24, true],
    [10, -20, false],
    [-13, -16, false],
    [5, -12, true],
    [-7, -8, true],
    [13, -8, false],
    [-14, -3, false]
  ];
  const stem = colorOf(mat("leaf", 3));
  for (const [dx, dy] of leaves) {
    c.line(Math.round(bx), Math.round(by), Math.round(bx) + dx, Math.round(by) + dy + 2, stem);
  }
  for (const [dx, dy, light] of leaves) {
    c.stamp(Math.round(bx) + dx - 5, Math.round(by) + dy - 3, MONSTERA_LEAF, light ? LEAF_LIGHT : LEAF_DARK, dx > 0);
  }
}

function drawSnakePlant(c: Canvas): void {
  c.cyl({ cx: 0, cy: 0, r: 6, z0: 0, z1: 10, mat: mat("clay", 3), cap: mat("umber", 4) });
  const blades: readonly (readonly [number, number, boolean])[] = [
    [-2, 0, true],
    [3, 2, false],
    [-6, 4, false],
    [6, 5, true],
    [-9, 7, true],
    [0, 6, false]
  ];
  for (const [dx, dy, light] of blades) {
    const [sx, sy] = c.local(0, 0, 10);
    c.stamp(Math.round(sx) + dx - 1, Math.round(sy) + dy - 9, SNAKE_BLADE, {
      y: colorOf(mat("sun", 2)),
      G: colorOf(mat("leaf", light ? 2 : 3)),
      g: colorOf(mat("leaf", light ? 3 : 4))
    });
  }
}

function drawCatBed(c: Canvas): void {
  c.cyl({ cx: 0, cy: 0, r: 13, z0: 0, z1: 7, mat: mat("plum", 2), cap: null });
  c.plane(7, -14, -14, 14, 14, (x, y) => {
    const d = x * x + y * y;
    if (d > 13 * 13) {
      return undefined;
    }
    if (d > 9.5 * 9.5) {
      return colorOf(mat("plum", 1));
    }
    if (d > 7.5 * 7.5) {
      return colorOf(mat("plum", 4));
    }
    return colorOf(mat("cream", 2));
  });
}

function drawCatBowl(c: Canvas): void {
  c.box({ x0: -12, x1: 12, y0: -7, y1: 7, z0: 0, z1: 1, mat: mat("paper", 3), top: mat("paper", 2) });
  c.cyl({ cx: -6, cy: 0, r: 4.5, z0: 1, z1: 5, mat: mat("metal", 2), cap: mat("umber", 3) });
  c.cyl({ cx: 6, cy: 0, r: 4.5, z0: 1, z1: 5, mat: mat("metal", 2), cap: mat("ink", 1) });
}

function drawRug(c: Canvas, halfX: number, halfY: number): void {
  c.plane(0, -halfX, -halfY, halfX, halfY, (x, y) => {
    const edge = Math.min(halfX - Math.abs(x), halfY - Math.abs(y));
    if (edge < 3) {
      // 流苏
      const along = Math.abs(x) > Math.abs(y) ? y : x;
      return Math.floor((along + 96) / 2) % 2 === 0 ? colorOf(mat("paper", 2)) : undefined;
    }
    if (edge < 5) {
      return colorOf(mat("ink", 4));
    }
    if (edge < 9) {
      return colorOf(mat("cream", 2));
    }
    if (edge < 11) {
      return colorOf(mat("ink", 4));
    }
    const m = Math.abs(x) + Math.abs(y);
    if (m < 5) {
      return colorOf(mat("sun", 2));
    }
    if (m < 7) {
      return colorOf(mat("cream", 2));
    }
    if (m < 16) {
      return colorOf(mat("ink", 2));
    }
    if (m < 18) {
      return colorOf(mat("cream", 2));
    }
    const lattice =
      (((x + y) % 24) + 24) % 24 < 2 || (((x - y) % 24) + 24) % 24 < 2;
    return colorOf(mat("ink", lattice ? 2 : 3));
  });
}

const EYE: readonly string[] = ["www", "wkw", "www"];
const EYE_MAP: Readonly<Record<string, number>> = {
  w: colorOf(mat("paper", 0)),
  k: colorOf(mat("night", 2))
};

function drawSquidPouf(c: Canvas): void {
  // 触手足
  for (const [tx, ty] of [
    [-12, 2],
    [-9, 9],
    [-2, 12],
    [6, 11],
    [11, 5],
    [12, -3]
  ] as const) {
    c.box({ x0: tx - 1, x1: tx + 1, y0: ty - 1, y1: ty + 1, z0: 0, z1: 3, mat: mat("rose", 3) });
  }
  c.cyl({ cx: 0, cy: 0, r: 11, z0: 0, z1: 9, mat: mat("rose", 2), cap: mat("rose", 1) });
  c.cyl({ cx: 0, cy: 0, r: 7, z0: 9, z1: 15, mat: mat("rose", 1), cap: mat("rose", 0) });
  const [sx, sy] = c.local(0, 0, 0);
  c.stamp(Math.round(sx) - 8, Math.round(sy) - 8, EYE, EYE_MAP);
  c.stamp(Math.round(sx) + 2, Math.round(sy) - 6, EYE, EYE_MAP);
}

export const PLANT_SPRITES: readonly SpriteDef[] = [
  {
    key: "plant-fiddle",
    kind: "furniture",
    footprint: [1, 1],
    height: 74,
    rotations: [0, 90, 180, 270],
    shadow: [{ x0: -7, y0: -7, x1: 7, y1: 7, h: 10 }],
    draw: drawFiddleLeaf
  },
  {
    key: "plant-leafy",
    kind: "furniture",
    footprint: [1, 1],
    height: 40,
    rotations: [0, 90, 180, 270],
    shadow: [{ x0: -6, y0: -6, x1: 6, y1: 6, h: 10 }],
    draw: drawMonstera
  },
  {
    key: "plant-snake",
    kind: "furniture",
    footprint: [1, 1],
    height: 30,
    rotations: [0, 90, 180, 270],
    shadow: [{ x0: -6, y0: -6, x1: 6, y1: 6, h: 10 }],
    draw: drawSnakePlant
  },
  {
    key: "cat-bed",
    kind: "furniture",
    footprint: [1, 1],
    height: 10,
    surface: 5,
    rotations: [0],
    mirror: true,
    draw: drawCatBed
  },
  {
    key: "cat-bowl",
    kind: "furniture",
    footprint: [1, 1],
    height: 8,
    rotations: [0],
    mirror: true,
    shadow: [{ x0: -12, y0: -7, x1: 12, y1: 7, h: 5 }],
    draw: drawCatBowl
  },
  {
    key: "rug",
    kind: "decal",
    footprint: [3, 2],
    height: 0,
    draw: (c) => {
      drawRug(c, 48, 32);
    }
  },
  {
    key: "rug-small",
    kind: "decal",
    footprint: [2, 2],
    height: 0,
    draw: (c) => {
      drawRug(c, 32, 32);
    }
  },
  {
    key: "decoration-squid-pouf",
    kind: "furniture",
    footprint: [1, 1],
    height: 18,
    rotations: [0, 90, 180, 270],
    draw: drawSquidPouf
  }
];
