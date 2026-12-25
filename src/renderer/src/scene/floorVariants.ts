// 木地板的铺法：木板两格长、相邻两行错开一格。
// 生成器与场景共用这一份规则，保证每块地砖都能选到正确的纹理。

export const FLOOR_VARIANTS = 8;

function hash(a: number, b: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 7, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * 变体编号 = 错缝奇偶 (1 位) + 上半块木板深浅 (1 位) + 下半块木板深浅 (1 位)。
 * 变体 0..3 的上半块木板从本格左缘开始，4..7 的下半块木板从本格左缘开始。
 */
export function floorVariantIndex(tileX: number, tileY: number): number {
  const row0 = tileY * 2;
  const row1 = row0 + 1;
  const parity = ((tileX % 2) + 2) % 2;
  const segment0 = Math.floor(tileX / 2);
  const segment1 = Math.floor((tileX + 1) / 2);
  const tone0 = hash(row0, segment0) % 2;
  const tone1 = hash(row1, segment1) % 2;
  return parity * 4 + tone0 * 2 + tone1;
}
