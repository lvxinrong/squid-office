/**
 * 猫趴键盘的几何回归。
 *
 * 猫必须真的落在键盘所在的桌面区域：身体盖住一部分键盘，不穿过显示器、不悬空，
 * 员工在座时也不挡手。这里的几何全部来自共享常量（scene/keyboard.ts、scene/catLoaf.ts、
 * tools/art/people.ts），并且直接渲染美术资源核对像素，不只是检查猫的状态字符串。
 */

import type { EmployeeId, FurniturePlacement } from "../../../../shared/world";
import { EMPLOYEE_IDS } from "../../../../shared/world";
import { LOAF_FRAME, loafBoxesAt, type ScreenBox } from "../catLoaf";
import {
  CAT_ON_FURNITURE_DEPTH,
  DESK_SURFACE_Z,
  DESK_TOP,
  KEYBOARD_BOX,
  KEYBOARD_TOP_Z,
  MONITOR_BASE,
  MONITOR_NECK,
  MONITOR_PANEL,
  MONITOR_SIDE,
  MONITOR_SIDE_BASE,
  catKeyboardAnchor,
  deskAnchor,
  deskLocalToScreen,
  keyboardLocalPoint
} from "../keyboard";
import { TILE_UNITS, seatAnchor } from "../placement";
import { project } from "../project";
import {
  EMPLOYEE_HEAD_TOP,
  STATUS_BUBBLE_BOB,
  STATUS_BUBBLE_SIZE,
  statusBubbleBox
} from "../statusBubble";
import { CAT_SHEETS } from "../tools/art/cat";
import { FX_SPRITES } from "../tools/art/fx";
import { FURNITURE_SPRITES } from "../tools/art/furniture";
import { BACK_SEATED_WRISTS, HAND_REACH, PEOPLE_FRAME } from "../tools/art/people";
import { PixelCanvas } from "../tools/canvas";
import { IsoCanvas } from "../tools/iso";
import { RAMP_INDEX, RAMP_STEPS, type RampName } from "../tools/palette";
import { assert, equal, test } from "../tools/__tests__/harness";
import { OFFICE_MAP, WORKSTATIONS } from "../../world/layout";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface LocalBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
}

const DESK_IDS: readonly string[] = ["desk-assistant", "desk-researcher", "desk-reviewer"];

function deskOf(id: string): FurniturePlacement {
  const placement = OFFICE_MAP.furniture.find((item) => item.id === id);
  assert(placement !== undefined, "地图里没有 " + id);
  return placement;
}

function deskOfEmployee(id: EmployeeId): FurniturePlacement {
  return deskOf(WORKSTATIONS[id].deskId);
}

function screenPoint(local: Point, z: number): Point {
  return deskLocalToScreen(local, z);
}

/** 桌面局部坐标里的一块矩形在高度 z 处的屏幕多边形（相对桌子锚点）。 */
function polygonOfBox(box: LocalBox, z: number): Point[] {
  return [
    screenPoint({ x: box.x0, y: box.y0 }, z),
    screenPoint({ x: box.x1, y: box.y0 }, z),
    screenPoint({ x: box.x1, y: box.y1 }, z),
    screenPoint({ x: box.x0, y: box.y1 }, z)
  ];
}

/** 长方体的六个面：凸体的轮廓就是这六个面投影的并集。 */
function facesOfBox(box: LocalBox): Point[][] {
  const p = (x: number, y: number, z: number): Point => screenPoint({ x, y }, z);
  return [
    [p(box.x0, box.y0, box.z0), p(box.x1, box.y0, box.z0), p(box.x1, box.y1, box.z0), p(box.x0, box.y1, box.z0)],
    [p(box.x0, box.y0, box.z1), p(box.x1, box.y0, box.z1), p(box.x1, box.y1, box.z1), p(box.x0, box.y1, box.z1)],
    [p(box.x1, box.y0, box.z0), p(box.x1, box.y1, box.z0), p(box.x1, box.y1, box.z1), p(box.x1, box.y0, box.z1)],
    [p(box.x0, box.y0, box.z0), p(box.x0, box.y1, box.z0), p(box.x0, box.y1, box.z1), p(box.x0, box.y0, box.z1)],
    [p(box.x0, box.y1, box.z0), p(box.x1, box.y1, box.z0), p(box.x1, box.y1, box.z1), p(box.x0, box.y1, box.z1)],
    [p(box.x0, box.y0, box.z0), p(box.x1, box.y0, box.z0), p(box.x1, box.y0, box.z1), p(box.x0, box.y0, box.z1)]
  ];
}

function boxPolygon(box: ScreenBox): Point[] {
  return [
    { x: box.x0, y: box.y0 },
    { x: box.x1, y: box.y0 },
    { x: box.x1, y: box.y1 },
    { x: box.x0, y: box.y1 }
  ];
}

/** 凸多边形是否相交（分离轴）。 */
function intersects(a: readonly Point[], b: readonly Point[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i += 1) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      if (!p1 || !p2) {
        continue;
      }
      const nx = p2.y - p1.y;
      const ny = p1.x - p2.x;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const q of a) {
        const d = q.x * nx + q.y * ny;
        minA = Math.min(minA, d);
        maxA = Math.max(maxA, d);
      }
      for (const q of b) {
        const d = q.x * nx + q.y * ny;
        minB = Math.min(minB, d);
        maxB = Math.max(maxB, d);
      }
      if (maxA <= minB || maxB <= minA) {
        return false;
      }
    }
  }
  return true;
}

/** 点到多边形的距离：在多边形内为 0，否则是到最近边的距离。 */
function distanceToPolygon(poly: readonly Point[], point: Point): number {
  if (pointInPolygon(poly, point)) {
    return 0;
  }
  let best = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    if (!p1 || !p2) {
      continue;
    }
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) {
      continue;
    }
    const t = Math.max(
      0,
      Math.min(1, ((point.x - p1.x) * dx + (point.y - p1.y) * dy) / lengthSquared)
    );
    best = Math.min(best, Math.hypot(point.x - (p1.x + t * dx), point.y - (p1.y + t * dy)));
  }
  return best;
}

function pointInPolygon(poly: readonly Point[], point: Point): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    if (!p1 || !p2) {
      continue;
    }
    const cross = (p2.x - p1.x) * (point.y - p1.y) - (p2.y - p1.y) * (point.x - p1.x);
    if (cross === 0) {
      continue;
    }
    const current = cross > 0 ? 1 : -1;
    if (sign === 0) {
      sign = current;
    } else if (current !== sign) {
      return false;
    }
  }
  return true;
}

/** 多边形里被这些盒子盖住的比例（按 0.5 像素采样）。 */
function coverage(poly: readonly Point[], boxes: readonly ScreenBox[]): number {
  const xs = poly.map((point) => point.x);
  const ys = poly.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  let total = 0;
  let hit = 0;
  for (let x = minX + 0.25; x <= maxX; x += 0.5) {
    for (let y = minY + 0.25; y <= maxY; y += 0.5) {
      const point = { x, y };
      if (!pointInPolygon(poly, point)) {
        continue;
      }
      total += 1;
      if (boxes.some((box) => point.x >= box.x0 && point.x <= box.x1 && point.y >= box.y0 && point.y <= box.y1)) {
        hit += 1;
      }
    }
  }
  return total === 0 ? 0 : hit / total;
}

function overlapArea(a: ScreenBox, b: ScreenBox): number {
  const width = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const height = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return width <= 0 || height <= 0 ? 0 : width * height;
}

/** 猫趴键盘时的画面锚点，相对桌子锚点（和运行时一样走 project 取整）。 */
function catAnchorOnScreen(desk: FurniturePlacement): Point {
  const anchor = catKeyboardAnchor(desk);
  assert(anchor !== null, "桌子旋转过，算不出猫的落点");
  const deskPoint = project(deskAnchor(desk).x, deskAnchor(desk).y);
  const catPoint = project(anchor.x, anchor.y, anchor.zPx);
  return { x: catPoint.x - deskPoint.x, y: catPoint.y - deskPoint.y };
}

/** 员工在座时，双手相对桌子锚点的屏幕范围。 */
function handBoxes(id: EmployeeId): ScreenBox[] {
  const seat = seatAnchor(WORKSTATIONS[id].seat);
  const desk = deskOfEmployee(id);
  const deskPoint = project(deskAnchor(desk).x, deskAnchor(desk).y);
  const seatPoint = project(seat.x, seat.y);
  const dx = seatPoint.x - deskPoint.x;
  const dy = seatPoint.y - deskPoint.y;
  return BACK_SEATED_WRISTS.map(([wx, wy]) => ({
    x0: dx + wx - PEOPLE_FRAME.anchorX - HAND_REACH.left,
    x1: dx + wx - PEOPLE_FRAME.anchorX + HAND_REACH.right,
    y0: dy + wy - PEOPLE_FRAME.anchorY - HAND_REACH.up,
    y1: dy + wy - PEOPLE_FRAME.anchorY + HAND_REACH.down
  }));
}

function rampOf(index: number): RampName | null {
  if (index <= 0) {
    return null;
  }
  const ramp = Math.floor((index - 1) / RAMP_STEPS);
  for (const [name, value] of Object.entries(RAMP_INDEX)) {
    if (value === ramp) {
      return name as RampName;
    }
  }
  return null;
}

function inkBounds(canvas: PixelCanvas): ScreenBox {
  let x0 = canvas.width;
  let y0 = canvas.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      if (canvas.get(x, y) > 0) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  return { x0, y0, x1, y1 };
}

test("猫趴键盘：三张桌子的落点都由键盘几何算出来", () => {
  for (const id of DESK_IDS) {
    const desk = deskOf(id);
    equal(desk.rotation, 0, id + " 必须是未旋转的桌子");
    const anchor = catKeyboardAnchor(desk);
    assert(anchor !== null, id + " 应该能算出猫的落点");
    const grid = deskAnchor(desk);
    const local = keyboardLocalPoint();
    equal(anchor.x, grid.x + local.x / TILE_UNITS, id + " 的猫落点 x");
    equal(anchor.y, grid.y + local.y / TILE_UNITS, id + " 的猫落点 y");
    equal(anchor.zPx, KEYBOARD_TOP_Z, id + " 的猫落点高度");
  }
});

test("猫趴键盘：落点在键盘上，也在桌面上（不悬空）", () => {
  for (const id of DESK_IDS) {
    const desk = deskOf(id);
    const keyboard = polygonOfBox(
      { ...KEYBOARD_BOX, z0: DESK_SURFACE_Z, z1: KEYBOARD_TOP_Z },
      KEYBOARD_TOP_Z
    );
    // 共享几何算出来的落点（未取整）必须落在键盘上；
    // 运行时坐标取整到整像素，允许离键盘不超过 1 像素。
    const ideal = screenPoint(keyboardLocalPoint(), KEYBOARD_TOP_Z);
    assert(pointInPolygon(keyboard, ideal), id + " 的猫落点不在键盘上");
    const point = catAnchorOnScreen(desk);
    assert(
      distanceToPolygon(keyboard, point) <= 1,
      id + " 的猫落点离键盘 " + distanceToPolygon(keyboard, point).toFixed(2) + " 像素"
    );
    assert(
      pointInPolygon(polygonOfBox(DESK_TOP, DESK_SURFACE_Z), point),
      id + " 的猫没有落在桌面上"
    );
  }
});

test("猫趴键盘：身体盖住键盘的一部分，也留出一部分", () => {
  for (const id of DESK_IDS) {
    const point = catAnchorOnScreen(deskOf(id));
    const boxes = loafBoxesAt(point.x, point.y);
    const keyboard = polygonOfBox(
      { ...KEYBOARD_BOX, z0: DESK_SURFACE_Z, z1: KEYBOARD_TOP_Z },
      KEYBOARD_TOP_Z
    );
    const ratio = coverage(keyboard, [boxes.head, boxes.body, boxes.tail]);
    assert(
      ratio >= 0.25 && ratio <= 0.9,
      id + " 的猫盖住键盘的比例是 " + ratio.toFixed(3) + "，期望在 0.25 到 0.9 之间"
    );
  }
});

test("猫趴键盘：不穿过显示器（主屏、底座、支架和竖屏）", () => {
  const monitors: readonly LocalBox[] = [
    MONITOR_PANEL,
    MONITOR_BASE,
    MONITOR_NECK,
    MONITOR_SIDE,
    MONITOR_SIDE_BASE
  ];
  for (const id of DESK_IDS) {
    const point = catAnchorOnScreen(deskOf(id));
    const boxes = loafBoxesAt(point.x, point.y);
    const parts = [boxes.head, boxes.body, boxes.tail].map(boxPolygon);
    for (const monitor of monitors) {
      for (const face of facesOfBox(monitor)) {
        for (const part of parts) {
          assert(!intersects(part, face), id + " 的猫穿过了显示器部件");
        }
      }
    }
  }
});

test("猫趴键盘：员工在座时手不被猫挡住", () => {
  for (const id of EMPLOYEE_IDS) {
    const desk = deskOfEmployee(id);
    const point = catAnchorOnScreen(desk);
    const boxes = loafBoxesAt(point.x, point.y);
    const parts = [boxes.head, boxes.body, boxes.tail];
    let area = 0;
    for (const hand of handBoxes(id)) {
      for (const part of parts) {
        area += overlapArea(hand, part);
      }
    }
    assert(area <= 16, id + " 的猫压住了员工的手，重叠 " + area.toFixed(1) + " 平方像素");

    // 猫画在员工之后：手永远画在猫上面。
    const anchor = deskAnchor(desk);
    const catDepth = anchor.x + anchor.y + CAT_ON_FURNITURE_DEPTH;
    const seat = seatAnchor(WORKSTATIONS[id].seat);
    assert(catDepth < seat.x + seat.y, id + " 的猫必须画在员工之后");
  }
});

test("猫趴键盘：离开工位时落点不变", () => {
  for (const id of EMPLOYEE_IDS) {
    const desk = deskOfEmployee(id);
    const anchor = catKeyboardAnchor(desk);
    assert(anchor !== null, "算不出猫的落点");
    const grid = deskAnchor(desk);
    const local = keyboardLocalPoint();
    equal(anchor.x, grid.x + local.x / TILE_UNITS, "落点只取决于桌子，与员工在不在座无关");
    equal(anchor.y, grid.y + local.y / TILE_UNITS, "落点只取决于桌子，与员工在不在座无关");
  }
});

test("猫趴键盘：美术帧的墨迹和版面常量一致", () => {
  const sheet = CAT_SHEETS.find((item) => item.key === "cat");
  const frame = sheet?.frames.find((item) => item.name === "keyboard-0");
  assert(frame !== undefined, "猫精灵表里没有 keyboard-0");
  const canvas = new IsoCanvas(LOAF_FRAME.width, LOAF_FRAME.height, LOAF_FRAME.anchorX, LOAF_FRAME.anchorY, 0);
  frame.draw(canvas);
  const ink = inkBounds(canvas);
  const boxes = loafBoxesAt(LOAF_FRAME.anchorX, LOAF_FRAME.anchorY);
  const union: ScreenBox = {
    x0: Math.min(boxes.head.x0, boxes.body.x0, boxes.tail.x0),
    y0: Math.min(boxes.head.y0, boxes.body.y0, boxes.tail.y0),
    x1: Math.max(boxes.head.x1, boxes.body.x1, boxes.tail.x1),
    y1: Math.max(boxes.head.y1, boxes.body.y1, boxes.tail.y1)
  };
  assert(
    ink.x0 >= union.x0 - 1 && ink.x1 <= union.x1 + 1 && ink.y0 >= union.y0 - 1 && ink.y1 <= union.y1 + 1,
    "渲染出来的墨迹 " +
      JSON.stringify(ink) +
      " 超出版面范围 " +
      JSON.stringify(union)
  );
  assert(ink.x1 - ink.x0 >= 20 && ink.y1 - ink.y0 >= 10, "猫帧的墨迹太小，版面常量可能没生效");
});

test("键盘确实画在共享几何规定的位置", () => {
  for (const id of DESK_IDS) {
    const def = FURNITURE_SPRITES.find((item) => item.key === id);
    assert(def !== undefined, "没有 " + id + " 的精灵定义");
    const canvas = new IsoCanvas(200, 200, 100, 120, 0);
    def.draw(canvas);
    const center = keyboardLocalPoint(0.5, 0.5);
    const onKeyboard = screenPoint(center, KEYBOARD_TOP_Z);
    const keyPixel = canvas.get(
      Math.round(canvas.ox + onKeyboard.x),
      Math.round(canvas.oy + onKeyboard.y)
    );
    equal(rampOf(keyPixel), "paper", id + " 的键盘中心应该是键盘材质");
    const onDesk = screenPoint({ x: center.x, y: KEYBOARD_BOX.y0 - 3 }, DESK_SURFACE_Z);
    const deskPixel = canvas.get(Math.round(canvas.ox + onDesk.x), Math.round(canvas.oy + onDesk.y));
    equal(rampOf(deskPixel), "birch", id + " 的键盘旁边应该是桌面材质");
  }
});

test("猫趴键盘：不遮挡员工头顶的等待确认气泡", () => {
  const sprite = FX_SPRITES.find((item) => item.key === "icon-waiting");
  assert(sprite !== undefined, "没有等待确认气泡的精灵定义");
  equal(sprite.size?.[0], STATUS_BUBBLE_SIZE.width, "气泡宽度要和版面常量一致");
  equal(sprite.size?.[1], STATUS_BUBBLE_SIZE.height, "气泡高度要和版面常量一致");

  for (const id of EMPLOYEE_IDS) {
    const desk = deskOfEmployee(id);
    const deskPoint = project(deskAnchor(desk).x, deskAnchor(desk).y);
    const seat = seatAnchor(WORKSTATIONS[id].seat);
    const seatPoint = project(seat.x, seat.y);
    const headX = seatPoint.x - deskPoint.x;
    const headY = seatPoint.y - deskPoint.y - EMPLOYEE_HEAD_TOP;
    const cat = catAnchorOnScreen(desk);
    const boxes = loafBoxesAt(cat.x, cat.y);
    const parts = [boxes.head, boxes.body, boxes.tail];
    // 气泡上下浮动，取三个极端位置都要让开。
    for (const bob of [-STATUS_BUBBLE_BOB, 0, STATUS_BUBBLE_BOB]) {
      const bubble = statusBubbleBox(headX, headY, bob);
      for (const part of parts) {
        equal(overlapArea(bubble, part), 0, id + " 的猫挡住了等待确认气泡");
      }
    }
  }
});
