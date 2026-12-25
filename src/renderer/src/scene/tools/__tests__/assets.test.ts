/**
 * 素材生成一致性验证：在内存里完整构建一次资源，检查清单结构、帧完整性和可复现性。
 * 磁盘上的交付资源是否与生成器同步，由 build-assets.sh --check 负责。
 */

import { SHEETS, SPRITES } from "../art/index";
import { buildAssets, type BuiltSprite } from "../build";
import { IsoCanvas, colorOf, mat } from "../iso";
import { assert, equal, test } from "./harness";

const DIRECTIONS: readonly string[] = ["sw", "se", "ne", "nw"];

/** 运行时可能用到的员工姿态与帧数（见 scene/actors.ts 的 employeePose）。 */
const EMPLOYEE_POSES: readonly (readonly [string, number])[] = [
  ["idle", 2],
  ["walk", 4],
  ["type", 2],
  ["wait", 2],
  ["sit", 1],
  ["unknown", 2]
];

/** 运行时可能用到的猫的定向动画（见 scene/actors.ts 的 catPlacement）。 */
const CAT_DIRECTIONAL: readonly (readonly [string, number])[] = [
  ["stand", 1],
  ["walk", 4],
  ["eat", 2],
  ["watch", 2],
  ["ignore", 2],
  ["knock", 2]
];

/** 不带方向的猫动画。 */
const CAT_PLAIN: readonly string[] = ["sleep-0", "sleep-1", "keyboard-0", "keyboard-1"];

const EMPLOYEE_IDS: readonly string[] = ["assistant", "researcher", "reviewer"];

/** 三层书架：每层的层板下沿 v 与层板本身。 */
const SHELF_BANDS: readonly (readonly [number, number])[] = [
  [2, 20],
  [22, 40],
  [42, 62]
];

const BACK_PANEL = colorOf(mat("walnut", 5));
const BOARD = colorOf(mat("walnut", 3));

test("清单：每个精灵都带原点，阴影与靠背引用都能解析", () => {
  const { atlas, files } = buildAssets(SPRITES, SHEETS);
  const names = new Set(files.map((file) => file.name));
  for (const [key, meta] of Object.entries(atlas.sprites)) {
    const origin = meta.origin;
    assert(origin !== undefined, key + " 缺少 origin");
    assert(
      origin[0] >= 0 && origin[0] <= meta.width && origin[1] >= 0 && origin[1] <= meta.height,
      key + " 的 origin 越界"
    );
    assert(names.has(meta.file), key + " 的文件 " + meta.file + " 没有生成");
    if (meta.shadow !== undefined) {
      const shadow = atlas.sprites[meta.shadow];
      assert(shadow !== undefined, key + " 的阴影 " + meta.shadow + " 不存在");
      assert(shadow.kind === "shadow", key + " 的阴影类型不对");
      assert(shadow.origin !== undefined, key + " 的阴影缺少 origin");
    }
    if (meta.back !== undefined) {
      assert(atlas.sprites[meta.back] !== undefined, key + " 的靠背 " + meta.back + " 不存在");
    }
    if (meta.rotations !== undefined) {
      for (const [angle, target] of Object.entries(meta.rotations)) {
        assert(atlas.sprites[target] !== undefined, key + " 的 " + angle + "° 变体 " + target + " 不存在");
      }
    }
  }
});

test("清单：阴影锚点落在占地中心而不是图片底边", () => {
  const { atlas } = buildAssets(SPRITES, SHEETS);
  let count = 0;
  for (const [key, meta] of Object.entries(atlas.sprites)) {
    if (meta.kind !== "shadow") {
      continue;
    }
    count += 1;
    const origin = meta.origin;
    assert(origin !== undefined, key + " 缺少 origin");
    equal(origin[0], meta.width / 2, key + " 的阴影锚点不在水平中心");
    assert(origin[1] < meta.height, key + " 的阴影锚点应该在图片底边之上");
  }
  assert(count > 0, "没有生成任何阴影");
});

test("精灵表：员工与猫的每一帧都存在", () => {
  const { atlas } = buildAssets(SPRITES, SHEETS);
  for (const id of EMPLOYEE_IDS) {
    const sheet = atlas.sheets["employee-" + id];
    assert(sheet !== undefined, "缺少员工精灵表 employee-" + id);
    for (const [pose, count] of EMPLOYEE_POSES) {
      for (const dir of DIRECTIONS) {
        for (let i = 0; i < count; i += 1) {
          const name = pose + "-" + i + "-" + dir;
          assert(sheet.frames[name] !== undefined, "employee-" + id + " 缺少帧 " + name);
        }
      }
    }
  }
  const cat = atlas.sheets.cat;
  assert(cat !== undefined, "缺少猫精灵表");
  for (const [pose, count] of CAT_DIRECTIONAL) {
    for (const dir of DIRECTIONS) {
      for (let i = 0; i < count; i += 1) {
        const name = pose + "-" + i + "-" + dir;
        assert(cat.frames[name] !== undefined, "cat 缺少帧 " + name);
      }
    }
  }
  for (const name of CAT_PLAIN) {
    assert(cat.frames[name] !== undefined, "cat 缺少帧 " + name);
  }
});

test("生成器可复现：连续两次构建逐字节相同", () => {
  const first = buildAssets(SPRITES, SHEETS);
  const second = buildAssets(SPRITES, SHEETS);
  equal(first.files.length, second.files.length, "文件数量不同");
  for (let index = 0; index < first.files.length; index += 1) {
    const a = first.files[index];
    const b = second.files[index];
    assert(a !== undefined && b !== undefined, "文件缺失");
    equal(a.name, b.name, "文件顺序不同");
    equal(a.bytes.length, b.bytes.length, a.name + " 长度不同");
    for (let byte = 0; byte < a.bytes.length; byte += 1) {
      if (a.bytes[byte] !== b.bytes[byte]) {
        assert(false, a.name + " 第 " + byte + " 字节不同");
      }
    }
  }
  equal(JSON.stringify(first.atlas), JSON.stringify(second.atlas), "atlas 不同");
});

/** 把正面上的像素还原成 (u, v) → 调色板索引，只看旋转 0 的精灵。 */
function facePixels(
  sprite: BuiltSprite,
  box: { readonly x0: number; readonly y0: number; readonly z0: number; readonly x1: number; readonly y1: number; readonly z1: number },
  face: "px" | "py"
): Map<string, number> {
  const canvas = sprite.canvas as IsoCanvas;
  const out = new Map<string, number>();
  for (let py = 0; py < canvas.height; py += 1) {
    for (let px = 0; px < canvas.width; px += 1) {
      const dx2 = 2 * (px - canvas.ox) + 1;
      const dy2 = 2 * (py - canvas.oy) + 1;
      let u: number;
      let v: number;
      if (face === "px") {
        const y2 = 2 * box.x1 - dx2;
        const z4 = 2 * box.x1 + y2 - 2 * dy2;
        if (y2 < 2 * box.y0 || y2 >= 2 * box.y1 || z4 < 4 * box.z0 || z4 >= 4 * box.z1) {
          continue;
        }
        u = Math.floor(y2 / 2) - box.y0;
        v = Math.floor(z4 / 4) - box.z0;
      } else {
        const x2 = dx2 + 2 * box.y1;
        const z4 = x2 + 2 * box.y1 - 2 * dy2;
        if (x2 < 2 * box.x0 || x2 >= 2 * box.x1 || z4 < 4 * box.z0 || z4 >= 4 * box.z1) {
          continue;
        }
        u = Math.floor(x2 / 2) - box.x0;
        v = Math.floor(z4 / 4) - box.z0;
      }
      out.set(u + "," + v, canvas.get(px, py));
    }
  }
  return out;
}

function checkShelf(
  key: string,
  box: { readonly x0: number; readonly y0: number; readonly z0: number; readonly x1: number; readonly y1: number; readonly z1: number },
  face: "px" | "py",
  columns: readonly (readonly [number, number])[]
): void {
  const { sprites } = buildAssets(SPRITES, SHEETS);
  const sprite = sprites.get(key);
  assert(sprite !== undefined, "缺少精灵 " + key);
  const pixels = facePixels(sprite, box, face);
  const width = face === "px" ? box.y1 - box.y0 : box.x1 - box.x0;
  equal(pixels.size, width * (box.z1 - box.z0), key + " 正面像素数不对（光栅化不完整）");

  // 只看书格里的列，立板和层板不算书。
  const bookColumns: number[] = [];
  for (const [from, to] of columns) {
    for (let u = from; u < to; u += 1) {
      bookColumns.push(u);
    }
  }

  const signatures: string[] = [];
  for (const [from, to] of SHELF_BANDS) {
    // 层板下面那一行必须全是背板：书不能顶到层板，也说明这一层用的是自己的数据。
    for (const u of bookColumns) {
      equal(pixels.get(u + "," + (to - 1)), BACK_PANEL, key + " 第 " + from + " 层顶部被书顶穿（u=" + u + "）");
    }
    const colors = new Set<number>();
    let books = 0;
    let signature = "";
    for (const u of bookColumns) {
      for (let v = from; v < to; v += 1) {
        const color = pixels.get(u + "," + v) ?? 0;
        signature += String(color).padStart(3, "0");
        if (color !== BACK_PANEL && color !== BOARD) {
          colors.add(color);
          books += 1;
        }
      }
    }
    assert(books > 0, key + " 第 " + from + " 层没有书");
    assert(colors.size >= 4, key + " 第 " + from + " 层只有 " + colors.size + " 种颜色");
    signatures.push(signature);
  }
  assert(signatures[0] !== signatures[1], key + " 第一层和第二层的书完全一样");
  assert(signatures[1] !== signatures[2], key + " 第二层和第三层的书完全一样");
  assert(signatures[0] !== signatures[2], key + " 第一层和第三层的书完全一样");
}

test("书架：三层各有自己的书，没有被后写的层覆盖", () => {
  checkShelf(
    "bookshelf",
    { x0: -16, y0: -46, z0: 0, x1: -2, y1: 46, z1: 64 },
    "px",
    [
      [2, 30],
      [32, 61],
      [63, 90]
    ]
  );
});

test("高书架：三层各有自己的书，没有被后写的层覆盖", () => {
  checkShelf(
    "bookshelf-tall",
    { x0: -31, y0: -11, z0: 0, x1: 31, y1: 9, z1: 64 },
    "py",
    [
      [2, 30],
      [32, 60]
    ]
  );
});
