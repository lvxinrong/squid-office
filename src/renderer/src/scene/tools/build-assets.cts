// 资源生成入口（Node）。通过同目录的 build-assets.sh 运行：
//
//   bash src/renderer/src/scene/tools/build-assets.sh [--review <目录>]
//
// 产物写入 src/renderer/src/scene/assets：PNG 精灵、精灵表和 atlas.json。
// --review 会额外输出放大后的审阅拼图，方便检查像素。

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildAssets } from "./build";
import { OFFICE_MAP, REST_TILES, WORKSTATIONS } from "../../world/layout";
import { PALETTE_RGBA } from "./palette";
import { encodePng } from "./png";
import { renderRoom, type PreviewActor } from "./preview";
import { SHEETS, SPRITES } from "./art/index";
import { cropItem, drawText, renderPalette, renderSheet, type ReviewItem } from "./review";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

// 脚本会先切到仓库根目录再运行，所以默认输出目录按相对仓库根的路径计算。
const outDir = option("--out") ?? join(process.cwd(), "src", "renderer", "src", "scene", "assets");
const reviewDir = option("--review");
const only = option("--only");

const result = buildAssets(SPRITES, SHEETS);
const atlasText = JSON.stringify(result.atlas, null, 2) + "\n";
// --check：只做一致性检查，不写任何文件。
const checkOnly = process.argv.includes("--check");

if (checkOnly) {
  // 内存里重新生成的结果必须与磁盘上交付的资源逐字节相同，
  // 否则说明交付资源是旧的（曾经出现过猫精灵表缺帧的问题）。
  const problems: string[] = [];
  const expected = new Map<string, Uint8Array | string>([["atlas.json", atlasText]]);
  for (const file of result.files) {
    expected.set(file.name, file.bytes);
  }
  for (const [name, content] of expected) {
    const path = join(outDir, name);
    if (!existsSync(path)) {
      problems.push("缺少文件 " + name);
      continue;
    }
    const actual = readFileSync(path);
    const same =
      typeof content === "string"
        ? actual.toString("utf8") === content
        : actual.length === content.length && content.every((byte, index) => actual[index] === byte);
    if (!same) {
      problems.push("内容与生成器不一致 " + name);
    }
  }
  for (const name of readdirSync(outDir)) {
    if (name.endsWith(".png") && !expected.has(name)) {
      problems.push("多余文件 " + name);
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) {
      console.error("  ✗ " + problem);
    }
    console.error(
      problems.length + " 处不一致：交付资源与生成器不同步，请重新运行 build-assets.sh"
    );
    process.exitCode = 1;
  } else {
    console.log(
      "一致性检查通过：" + result.files.length + " 个 PNG 与 atlas.json 均与生成器逐字节相同"
    );
  }
} else {
  mkdirSync(outDir, { recursive: true });
  const keep = new Set(result.files.map((file) => file.name));
  for (const name of readdirSync(outDir)) {
    if (name.endsWith(".png") && !keep.has(name)) {
      unlinkSync(join(outDir, name));
    }
  }
  for (const file of result.files) {
    writeFileSync(join(outDir, file.name), file.bytes);
  }
  writeFileSync(join(outDir, "atlas.json"), atlasText);
}

if (reviewDir) {
  mkdirSync(reviewDir, { recursive: true });
  writeFileSync(join(reviewDir, "palette.png"), renderPalette(3));
  const items: ReviewItem[] = [];
  for (const [key, sprite] of result.sprites) {
    if (only && !key.startsWith(only)) {
      continue;
    }
    items.push({
      label: key,
      width: sprite.canvas.width,
      height: sprite.canvas.height,
      rgba: sprite.rgba
    });
  }
  for (const [key, canvas] of result.sheets) {
    if (only && !key.startsWith(only)) {
      continue;
    }
    items.push({
      label: key,
      width: canvas.width,
      height: canvas.height,
      rgba: canvas.toRGBA(PALETTE_RGBA)
    });
  }
  const scale = Number(option("--scale") ?? "3");
  // 按像素预算拆成多张，避免单张拼图过大。
  let page: ReviewItem[] = [];
  let budget = 0;
  let pageIndex = 0;
  const flush = (): void => {
    if (page.length === 0) {
      return;
    }
    pageIndex += 1;
    writeFileSync(
      join(reviewDir, "sprites-" + pageIndex + ".png"),
      renderSheet(page, { scale, maxWidth: 1500 })
    );
    page = [];
    budget = 0;
  };
  const crop = process.argv.includes("--nocrop") ? (item: ReviewItem): ReviewItem => item : cropItem;
  for (const raw of items) {
    const item = crop(raw);
    const cost = item.width * item.height * scale * scale;
    if (budget + cost > 500000) {
      flush();
    }
    page.push(item);
    budget += cost;
  }
  flush();
}

// --frames <精灵表键>：把一张精灵表按帧排成网格放大输出，方便逐帧检查角色。
const framesKey = option("--frames");
if (reviewDir && framesKey) {
  const canvas = result.sheets.get(framesKey);
  const meta = result.atlas.sheets[framesKey];
  if (canvas && meta) {
    const scale = Number(option("--scale") ?? "4");
    const cols = Number(option("--cols") ?? "13");
    const source = canvas.toRGBA(PALETTE_RGBA);
    const frameFilter = option("--frame-filter")?.split(",");
    const names = Object.keys(meta.frames).filter(
      (name) => !frameFilter || frameFilter.includes(name)
    );
    const rows = Math.ceil(names.length / cols);
    const cellW = meta.frameWidth * scale;
    const cellH = meta.frameHeight * scale;
    const gap = 6;
    const labelH = 9;
    const width = cols * (cellW + gap) + gap;
    const height = rows * (cellH + labelH + gap) + gap;
    const out = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      out[i * 4] = 146;
      out[i * 4 + 1] = 122;
      out[i * 4 + 2] = 94;
      out[i * 4 + 3] = 255;
    }
    names.forEach((name, index) => {
      const frame = meta.frames[name];
      if (!frame) {
        return;
      }
      const ox = gap + (index % cols) * (cellW + gap);
      const oy = gap + Math.floor(index / cols) * (cellH + labelH + gap);
      for (let py = 0; py < cellH; py += 1) {
        for (let px = 0; px < cellW; px += 1) {
          const sx = frame.x + Math.floor(px / scale);
          const sy = frame.y + Math.floor(py / scale);
          const s = (sy * canvas.width + sx) * 4;
          if ((source[s + 3] ?? 0) === 0) {
            continue;
          }
          const d = ((oy + py) * width + ox + px) * 4;
          out[d] = source[s] ?? 0;
          out[d + 1] = source[s + 1] ?? 0;
          out[d + 2] = source[s + 2] ?? 0;
          out[d + 3] = 255;
        }
      }
      // 地面线：检查脚是否落在同一水平线上。
      for (let px = 0; px < cellW; px += 1) {
        const d = ((oy + cellH - 1) * width + ox + px) * 4;
        if ((out[d] ?? 0) === 146 && (out[d + 1] ?? 0) === 122) {
          out[d] = 110;
          out[d + 1] = 92;
          out[d + 2] = 70;
        }
      }
      drawText(out, width, height, ox, oy + cellH + 2, name, 1, [40, 34, 30]);
    });
    writeFileSync(join(reviewDir, "frames-" + framesKey + ".png"), encodePng(width, height, out));
  }
}

// --lineup：三名员工各取几帧关键姿态排成对照图，检查比例、配色和辨识度。
if (reviewDir && process.argv.includes("--lineup")) {
  const scale = Number(option("--scale") ?? "6");
  const picks = (option("--picks") ?? "idle-0-sw,idle-0-se,idle-0-ne,idle-0-nw,walk-0-sw,walk-2-sw,type-0-ne,sit-0-ne,wait-0-sw,unknown-0-sw").split(",");
  const keys = [...result.sheets.keys()].filter((key) => key.startsWith("employee-"));
  const cellW = 32 * scale;
  const cellH = 48 * scale;
  const gap = 8;
  const labelH = 10;
  const width = picks.length * (cellW + gap) + gap;
  const height = keys.length * (cellH + labelH + gap) + gap;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = 146;
    out[i * 4 + 1] = 122;
    out[i * 4 + 2] = 94;
    out[i * 4 + 3] = 255;
  }
  keys.forEach((key, row) => {
    const canvas = result.sheets.get(key);
    const meta = result.atlas.sheets[key];
    if (!canvas || !meta) {
      return;
    }
    const source = canvas.toRGBA(PALETTE_RGBA);
    picks.forEach((pick, col) => {
      const frame = meta.frames[pick];
      if (!frame) {
        return;
      }
      const ox = gap + col * (cellW + gap);
      const oy = gap + row * (cellH + labelH + gap);
      for (let py = 0; py < cellH; py += 1) {
        for (let px = 0; px < cellW; px += 1) {
          const s = ((frame.y + Math.floor(py / scale)) * canvas.width + frame.x + Math.floor(px / scale)) * 4;
          if ((source[s + 3] ?? 0) === 0) {
            continue;
          }
          const d = ((oy + py) * width + ox + px) * 4;
          out[d] = source[s] ?? 0;
          out[d + 1] = source[s + 1] ?? 0;
          out[d + 2] = source[s + 2] ?? 0;
          out[d + 3] = 255;
        }
      }
      drawText(out, width, height, ox, oy + cellH + 2, pick, 1, [40, 34, 30]);
    });
  });
  writeFileSync(join(reviewDir, "lineup.png"), encodePng(width, height, out));
}

const roomFile = option("--room");
if (roomFile) {
  const focus = option("--room-focus")?.split(",").map((v) => Number.parseInt(v, 10));
  // --actors：在房间里放上员工，检查比例、遮挡和坐姿是否成立。
  const actors: PreviewActor[] = [];
  if (process.argv.includes("--actors")) {
    const seat = (id: keyof typeof WORKSTATIONS, frame: string): void => {
      const station = WORKSTATIONS[id];
      actors.push({
        label: id,
        spriteKey: "employee-" + id,
        x: station.seat.x * 32,
        y: station.seat.y * 32 + 4,
        z: 0,
        frame,
        bias: 0
      });
    };
    seat("assistant", "type-0-ne");
    seat("researcher", "type-1-ne");
    const rest = REST_TILES.reviewer;
    actors.push({
      label: "reviewer",
      spriteKey: "employee-reviewer",
      x: rest.x * 32,
      y: rest.y * 32,
      z: 0,
      frame: "idle-0-se"
    });
    // 猫：睡在沙发上（沙发表面高 14 像素）。
    actors.push({
      label: "cat",
      spriteKey: "cat",
      x: 80,
      y: 256,
      z: 14,
      frame: "sleep-0"
    });
    actors.push({
      label: "cat-bowl",
      spriteKey: "cat",
      x: 5 * 32 + 10,
      y: 9 * 32 - 2,
      z: 0,
      frame: "eat-0-sw",
      bias: 0.6
    });
  }
  const room = renderRoom(result, OFFICE_MAP, actors, {
    scale: Number(option("--room-scale") ?? "2"),
    background: [23, 21, 18],
    ...(focus && focus.length === 4 && focus.every((v) => Number.isFinite(v))
      ? { focus: { x: focus[0] ?? 0, y: focus[1] ?? 0, w: focus[2] ?? 1, h: focus[3] ?? 1 } }
      : {})
  });
  writeFileSync(roomFile, encodePng(room.width, room.height, room.rgba));
}

if (!checkOnly) {
  process.stdout.write(
    "已生成 " + result.files.length + " 个文件，" + Object.keys(result.atlas.sprites).length + " 个精灵\n"
  );
}
