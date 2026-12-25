// 调色板：每个色阶六个明度，亮部偏暖、暗部偏冷，保证整套资源在同一套颜色里。
// 索引 0 保留为透明。

export const RAMP_STEPS = 6;

export const RAMPS = [
  { name: "ink", colors: ["#b4d0dc", "#86abc2", "#5d87a3", "#406684", "#2d4963", "#1d3046"] },
  { name: "oak", colors: ["#f6dcae", "#e8c48d", "#d6a970", "#bd8b58", "#9a6c43", "#734d30"] },
  { name: "walnut", colors: ["#cfa174", "#b08357", "#91643f", "#744d30", "#573823", "#3d261a"] },
  { name: "birch", colors: ["#fef3d8", "#f5e0b5", "#e6c68f", "#cda671", "#a98554", "#80633d"] },
  { name: "cream", colors: ["#fdf6e7", "#f5ead3", "#e8d9b9", "#d3c099", "#b39f79", "#8c7a5c"] },
  { name: "teal", colors: ["#b5d6cd", "#8cb8ae", "#66988f", "#487870", "#335a55", "#223d3c"] },
  { name: "leaf", colors: ["#cfe6a4", "#a5cf7f", "#77b062", "#528d4c", "#3a6a3d", "#27492e"] },
  { name: "orange", colors: ["#ffe2ab", "#fbc377", "#f09c48", "#d6762e", "#ab5621", "#7d3c1a"] },
  { name: "paper", colors: ["#ffffff", "#f7f1e6", "#e8e1d3", "#cdc5b5", "#a79f90", "#7c756a"] },
  { name: "metal", colors: ["#e3e8ea", "#c2cad0", "#9da8b1", "#76818c", "#565f6a", "#3a414b"] },
  { name: "night", colors: ["#5a5262", "#463f4e", "#342e3b", "#25202b", "#19151e", "#100d14"] },
  { name: "coral", colors: ["#f7bca6", "#ec9276", "#d86c54", "#b44e3f", "#8a3830", "#602624"] },
  { name: "sun", colors: ["#fff5c2", "#fce488", "#f3c655", "#db9f33", "#b07823", "#7d5319"] },
  { name: "sky", colors: ["#ffe6b5", "#f9cb95", "#eba98a", "#bd8da0", "#827eab", "#4d5d8f"] },
  { name: "screen", colors: ["#33465a", "#27384a", "#1d2b3a", "#151f2b", "#0e151e", "#090d13"] },
  { name: "rose", colors: ["#fbd6cd", "#f4b0a6", "#e7867f", "#c66363", "#99474a", "#6c3137"] },
  { name: "dusk", colors: ["#c0aed0", "#9d8ab4", "#7b6a96", "#5d4e78", "#43385a", "#2e2640"] },
  { name: "skin", colors: ["#ffe4ca", "#f8cda8", "#eab088", "#d1926c", "#ab7253", "#7e513c"] },
  { name: "denim", colors: ["#8ba2c2", "#6882a6", "#4c6488", "#384c6a", "#27364e", "#1a2436"] },
  { name: "mustard", colors: ["#f6da92", "#e4be66", "#caa043", "#a6812f", "#7e6122", "#594419"] },
  { name: "umber", colors: ["#b08460", "#916545", "#734b32", "#573725", "#3f271b", "#2a1a12"] },
  { name: "clay", colors: ["#ecb891", "#d5966c", "#b9754f", "#97593a", "#723f2a", "#502b1d"] },
  { name: "plum", colors: ["#d9b8d6", "#b98fba", "#956a9a", "#714d78", "#523858", "#38263d"] },
  { name: "mint", colors: ["#d6f0e0", "#aee0c8", "#82c9ac", "#5cab8e", "#41866f", "#2c5f50"] }
] as const;

export type RampName = (typeof RAMPS)[number]["name"];

export const RAMP_INDEX: Readonly<Record<RampName, number>> = (() => {
  const table: Record<string, number> = {};
  RAMPS.forEach((ramp, index) => {
    table[ramp.name] = index;
  });
  return table as Record<RampName, number>;
})();

/** 调色板索引：0 为透明，其余按色阶顺序排列。 */
export function colorOf(ramp: RampName, step: number): number {
  const clamped = Math.max(0, Math.min(RAMP_STEPS - 1, Math.round(step)));
  return 1 + RAMP_INDEX[ramp] * RAMP_STEPS + clamped;
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

export const PALETTE_SIZE = 1 + RAMPS.length * RAMP_STEPS;

export const PALETTE_RGBA: Uint8Array = (() => {
  const table = new Uint8Array(256 * 4);
  RAMPS.forEach((ramp, rampIndex) => {
    ramp.colors.forEach((hex, step) => {
      const [r, g, b] = hexToRgb(hex);
      const offset = (1 + rampIndex * RAMP_STEPS + step) * 4;
      table[offset] = r;
      table[offset + 1] = g;
      table[offset + 2] = b;
      table[offset + 3] = 255;
    });
  });
  return table;
})();
