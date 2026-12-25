// 场景里的小部件：选中光圈、状态气泡和品牌乌贼标。

import { IsoCanvas, colorOf, mat } from "../iso";
import type { SpriteDef } from "../registry";

const OUTLINE = colorOf(mat("night", 4));
const PAPER = colorOf(mat("paper", 0));

/** 选中光圈：贴在地上的 2:1 椭圆环，暖黄色。 */
function selectRing(): SpriteDef {
  return {
    key: "fx-select-ring",
    kind: "fx",
    canvas: () => new IsoCanvas(60, 32, 30, 16, 0),
    draw: (c) => {
      const light = colorOf(mat("sun", 1));
      const mid = colorOf(mat("sun", 2));
      const dark = colorOf(mat("sun", 4));
      for (let y = 0; y < c.height; y += 1) {
        for (let x = 0; x < c.width; x += 1) {
          const nx = (x + 0.5 - 30) / 26;
          const ny = (y + 0.5 - 16) / 13;
          const d = nx * nx + ny * ny;
          if (d > 1 || d < 0.5) {
            continue;
          }
          // 上半圈受光、下半圈压暗，内外各留一圈深色边。
          const inner = d < 0.6;
          const lower = ny > 0.25;
          c.set(x, y, inner || lower ? (inner ? dark : mid) : light);
        }
      }
    }
  };
}

/** 状态气泡：椭圆形对话泡，尾巴指向左下。glyph 画在泡里。 */
function bubble(key: string, glyph: readonly string[], map: Readonly<Record<string, number>>): SpriteDef {
  return {
    key,
    kind: "icon",
    size: [16, 16],
    draw: (c) => {
      c.ellipse(8, 6, 7, 5.2, PAPER);
      c.poly(
        [
          [5, 10],
          [9, 10],
          [6, 14]
        ],
        PAPER
      );
      c.outline(OUTLINE);
      const width = glyph[0]?.length ?? 0;
      c.stamp(Math.round(8 - width / 2), 3, glyph, map);
    }
  };
}

const QUESTION: readonly string[] = [".ccc.", "c...c", "....c", "...c.", "..c..", ".....", "..c.."];

/** 品牌乌贼标：16×16，界面里放大两倍使用。 */
function squidMark(): SpriteDef {
  const rows: readonly string[] = [
    "................",
    ".......oo.......",
    "......oOOo......",
    ".....oOLOOo.....",
    "....oOLOOOOo....",
    "...oOOOOOOOOo...",
    "...oOWKOOWKOo...",
    "...oOOKOOKOOo...",
    "...oOOOOOOOOo...",
    "....oOOOOOOo....",
    ".....oOOOOo.....",
    "....oOOOOOOo....",
    "...oOOoOOoOOo...",
    "...oOo.oO.oOo...",
    "...oo..oo..oo...",
    "................"
  ];
  return {
    key: "icon-squid",
    kind: "icon",
    size: [16, 16],
    draw: (c) => {
      c.stamp(0, 0, rows, {
        o: OUTLINE,
        O: colorOf(mat("coral", 2)),
        L: colorOf(mat("coral", 1)),
        W: colorOf(mat("paper", 0)),
        K: colorOf(mat("night", 2))
      });
    }
  };
}

export const FX_SPRITES: readonly SpriteDef[] = [
  selectRing(),
  bubble("icon-waiting", ["c.c.c", "c.c.c"], { c: colorOf(mat("sun", 3)) }),
  bubble("icon-unknown", QUESTION, { c: colorOf(mat("coral", 3)) }),
  squidMark()
];
