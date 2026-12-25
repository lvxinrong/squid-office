import { EMPLOYEE_IDS } from "../../../../shared/world";
import type { GridPoint, OfficeMap } from "../../../../shared/world";
import {
  CAT_LAYOUT,
  EMPLOYEE_INITIAL_TILES,
  EMPLOYEE_PROFILES,
  OFFICE_FURNITURE,
  OFFICE_LAYOUT,
  OFFICE_MAP,
  OFFICE_OCCUPANCY,
  OFFICE_ROOM,
  REST_TILES,
  SEAT_OWNER_BY_FURNITURE_ID,
  WORKSTATIONS
} from "../layout";
import {
  findCatPath,
  findEmployeePath,
  planCatWalk,
  planEmployeeWalk
} from "../motion";
import {
  createOccupancy,
  getFootprintTiles,
  getFurnitureAnchor,
  getFurnitureFrontTile,
  getFurnitureOcclusionEntry,
  getTileOccupancy,
  isEmployeePassable,
  isInsideMap,
  isOpenTile,
  tileKey
} from "../occupancy";
import { assert, deepEqual, equal, test } from "./harness";

const EXPECTED_ASSET_KEYS = [
  "floor-wood",
  "desk-assistant",
  "desk-researcher",
  "desk-reviewer",
  "chair-office",
  "sofa",
  "bookshelf",
  "plant-leafy",
  "rug",
  "window",
  "door",
  "lamp",
  "cat-bed",
  "cat-bowl",
  "wall-clock",
  "mug",
  "book-stack"
];

function assertAdjacent(path: readonly GridPoint[]): void {
  for (let index = 1; index < path.length; index += 1) {
    const previous = path[index - 1];
    const next = path[index];
    assert(previous !== undefined && next !== undefined, "路径项缺失");
    const distance = Math.abs(previous.x - next.x) + Math.abs(previous.y - next.y);
    equal(distance, 1, "路径必须逐格四向移动");
  }
}

function assertInside(tile: GridPoint, label: string): void {
  assert(isInsideMap(OFFICE_MAP, tile), `${label} 超出地图: ${tile.x},${tile.y}`);
}

test("地图：三人、房间、工位、休息点和家具资产都完整合法", () => {
  equal(EMPLOYEE_IDS.join(","), "assistant,researcher,reviewer");
  equal(OFFICE_MAP.columns, 16);
  equal(OFFICE_MAP.rows, 12);
  equal(OFFICE_MAP.floorAssetKey, "floor-wood");
  deepEqual(OFFICE_ROOM.bounds, { x: 0, y: 0, width: 16, depth: 12 });
  equal(OFFICE_ROOM.name.length > 0, true);
  equal(OFFICE_LAYOUT.room, OFFICE_ROOM);
  equal(OFFICE_LAYOUT.map, OFFICE_MAP);
  equal(OFFICE_LAYOUT.workstations, WORKSTATIONS);
  equal(OFFICE_LAYOUT.cat, CAT_LAYOUT);

  deepEqual(
    EMPLOYEE_IDS.map((id) => EMPLOYEE_PROFILES[id].displayName),
    ["院长助理", "研发员", "审查员"]
  );
  for (const id of EMPLOYEE_IDS) {
    assert(EMPLOYEE_PROFILES[id].title.length > 0, `${id} 需要 title`);
  }

  const ids = new Set<string>();
  const covered = new Map<string, string>();
  for (const placement of OFFICE_FURNITURE) {
    assert(!ids.has(placement.id), `家具 ID 重复: ${placement.id}`);
    ids.add(placement.id);
    assert(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(placement.assetKey),
      `assetKey 必须是稳定的小写短横线字符串: ${placement.assetKey}`
    );
    assert(
      Number.isInteger(placement.footprint.width) &&
        Number.isInteger(placement.footprint.depth) &&
        placement.footprint.width > 0 &&
        placement.footprint.depth > 0,
      `${placement.id} footprint 非法`
    );
    for (const tile of getFootprintTiles(placement)) {
      assertInside(tile, placement.id);
      const key = tileKey(tile);
      assert(!covered.has(key), `${placement.id} 与 ${covered.get(key)} 在 ${key} 重叠`);
      covered.set(key, placement.id);
    }
  }

  equal(OFFICE_FURNITURE.length, OFFICE_MAP.furniture.length);
  const actualAssets = new Set([
    OFFICE_MAP.floorAssetKey,
    ...OFFICE_FURNITURE.map((placement) => placement.assetKey)
  ]);
  deepEqual([...actualAssets].sort(), [...EXPECTED_ASSET_KEYS].sort());

  const seats = new Set<string>();
  const keyboards = new Set<string>();
  for (const id of EMPLOYEE_IDS) {
    const workstation = WORKSTATIONS[id];
    const desk = OFFICE_OCCUPANCY.furnitureById[workstation.deskId];
    const chair = OFFICE_OCCUPANCY.furnitureById[workstation.chairId];
    assert(desk !== undefined && desk.kind === "desk", `${id} 的 desk 不存在`);
    assert(chair !== undefined && chair.kind === "chair", `${id} 的 chair 不存在`);
    assert(
      getFootprintTiles(chair).some(
        (tile) => tile.x === workstation.seat.x && tile.y === workstation.seat.y
      ),
      `${id} 的 seat 必须在椅子上`
    );
    assert(
      getFootprintTiles(desk).some(
        (tile) => tile.x === workstation.keyboard.x && tile.y === workstation.keyboard.y
      ),
      `${id} 的 keyboard 必须在桌上`
    );
    assertInside(workstation.seat, `${id}.seat`);
    assertInside(workstation.keyboard, `${id}.keyboard`);
    assertInside(workstation.watch, `${id}.watch`);
    equal(OFFICE_OCCUPANCY.seatByTile[tileKey(workstation.seat)], id);
    assert(isOpenTile(OFFICE_OCCUPANCY, workstation.watch), `${id} 的 watch 必须可行走`);
    assert(isOpenTile(OFFICE_OCCUPANCY, REST_TILES[id]), `${id} 的休息点必须可行走`);
    deepEqual(EMPLOYEE_INITIAL_TILES[id], REST_TILES[id]);
    assertInside(EMPLOYEE_INITIAL_TILES[id], `${id}.initial`);
    assert(seats.add(tileKey(workstation.seat)), "seat 必须唯一");
    assert(keyboards.add(tileKey(workstation.keyboard)), "keyboard 必须唯一");
    equal(SEAT_OWNER_BY_FURNITURE_ID[workstation.chairId], id);
  }
});

test("地图：边界、家具占用与座椅例外", () => {
  assert(isInsideMap(OFFICE_MAP, { x: 0, y: 0 }), "原点必须在界内");
  assert(isInsideMap(OFFICE_MAP, { x: 15, y: 11 }), "右下角必须在界内");
  assert(!isInsideMap(OFFICE_MAP, { x: 16, y: 0 }), "x 越界");
  assert(!isInsideMap(OFFICE_MAP, { x: 0, y: 12 }), "y 越界");
  assert(!isInsideMap(OFFICE_MAP, { x: -1, y: 0 }), "负坐标越界");
  assert(!isInsideMap(OFFICE_MAP, { x: 0.5, y: 1 }), "逻辑格必须是整数");

  const desk = getTileOccupancy(OFFICE_OCCUPANCY, { x: 4, y: 2 });
  assert(desk.blocked, "桌面应阻挡");
  assert(desk.furnitureIds.includes("desk-assistant"), "桌面占用 ID");
  equal(desk.seatFor, null);

  const ownSeat = WORKSTATIONS.assistant.seat;
  const seat = getTileOccupancy(OFFICE_OCCUPANCY, ownSeat);
  assert(seat.blocked, "椅子对普通通行仍是阻挡块");
  equal(seat.seatFor, "assistant");
  assert(isEmployeePassable(OFFICE_OCCUPANCY, ownSeat, "assistant"), "本人可进入自己的椅子");
  assert(!isEmployeePassable(OFFICE_OCCUPANCY, ownSeat, "researcher"), "他人不可进入该椅子");
  assert(
    !isEmployeePassable(OFFICE_OCCUPANCY, { x: 4, y: 2 }, "assistant"),
    "桌子阻挡所有员工"
  );
  assert(isEmployeePassable(OFFICE_OCCUPANCY, { x: 7, y: 8 }, "assistant"), "空地可通行");
  assert(!isEmployeePassable(OFFICE_OCCUPANCY, { x: -1, y: 0 }, "assistant"), "界外不可通行");

  const rug = getTileOccupancy(OFFICE_OCCUPANCY, { x: 5, y: 5 });
  assert(rug.furnitureIds.includes("rug"), "地毯占用信息应可查询");
  assert(!rug.blocked && isOpenTile(OFFICE_OCCUPANCY, { x: 5, y: 5 }), "地毯不阻挡");
  const door = getTileOccupancy(OFFICE_OCCUPANCY, { x: 7, y: 0 });
  assert(door.furnitureIds.includes("door") && !door.blocked, "门不阻挡");
  const windowTile = getTileOccupancy(OFFICE_OCCUPANCY, { x: 2, y: 0 });
  assert(windowTile.furnitureIds.includes("window-left") && !windowTile.blocked, "窗不阻挡");

  const empty = getTileOccupancy(OFFICE_OCCUPANCY, { x: 0, y: 0 });
  deepEqual(empty.furnitureIds, []);
  assert(!empty.blocked && empty.seatFor === null, "空地占用必须为空");
  deepEqual(getTileOccupancy(OFFICE_OCCUPANCY, { x: 12, y: 8 }).furnitureIds, []);
  assert(!isOpenTile(OFFICE_OCCUPANCY, { x: 16, y: 0 }), "界外不是开放格");
});

test("地图：员工寻路避开家具并到达自己的工位", () => {
  for (const id of EMPLOYEE_IDS) {
    const seat = WORKSTATIONS[id].seat;
    const path = findEmployeePath(
      OFFICE_OCCUPANCY,
      EMPLOYEE_INITIAL_TILES[id],
      seat,
      id
    );
    assert(path !== null, `${id} 必须能从初始位置到达工位`);
    assert(path.length > 0, "路径必须包含目的地");
    deepEqual(path[path.length - 1], seat);
    assertAdjacent([EMPLOYEE_INITIAL_TILES[id], ...path]);
    for (const tile of path.slice(0, -1)) {
      assert(isOpenTile(OFFICE_OCCUPANCY, tile), `${id} 的路径经过了阻挡格 ${tile.x},${tile.y}`);
    }
  }

  const assistantSeat = WORKSTATIONS.assistant.seat;
  assert(
    findEmployeePath(OFFICE_OCCUPANCY, EMPLOYEE_INITIAL_TILES.assistant, assistantSeat, "assistant")
      !== null,
    "自己的椅子可通过"
  );
  equal(
    findEmployeePath(
      OFFICE_OCCUPANCY,
      EMPLOYEE_INITIAL_TILES.assistant,
      WORKSTATIONS.researcher.seat,
      "assistant"
    ),
    null,
    "不能走到别人的椅子"
  );
  equal(
    findEmployeePath(
      OFFICE_OCCUPANCY,
      EMPLOYEE_INITIAL_TILES.assistant,
      { x: 4, y: 2 },
      "assistant"
    ),
    null,
    "不能走到桌面"
  );
  equal(
    findEmployeePath(
      OFFICE_OCCUPANCY,
      EMPLOYEE_INITIAL_TILES.assistant,
      { x: 16, y: 0 },
      "assistant"
    ),
    null,
    "不能走到界外"
  );
  equal(
    findEmployeePath(OFFICE_OCCUPANCY, { x: -1, y: 0 }, assistantSeat, "assistant"),
    null,
    "界外起点不可寻路"
  );
  deepEqual(
    findEmployeePath(OFFICE_OCCUPANCY, assistantSeat, assistantSeat, "assistant"),
    [],
    "起点即终点应返回空路径"
  );
});

test("地图：猫的可行走目标与路线", () => {
  const initial = CAT_LAYOUT.initialTile;
  assertInside(initial, "cat.initial");
  assert(
    getTileOccupancy(OFFICE_OCCUPANCY, initial).furnitureIds.includes("sofa"),
    "猫初始睡在沙发上"
  );
  deepEqual(CAT_LAYOUT.initialTile, OFFICE_OCCUPANCY.furnitureById["sofa"]?.position);

  const destinations: GridPoint[] = [
    ...CAT_LAYOUT.sleepSpots,
    ...CAT_LAYOUT.wanderSpots,
    ...CAT_LAYOUT.pushables.map((pushable) => pushable.spot),
    CAT_LAYOUT.bowlTile,
    ...EMPLOYEE_IDS.flatMap((id) => [WORKSTATIONS[id].watch, WORKSTATIONS[id].keyboard])
  ];

  const seen = new Set<string>();
  for (const destination of destinations) {
    assertInside(destination, "cat.destination");
    const key = tileKey(destination);
    assert(!seen.has(key), `猫目标重复: ${key}`);
    seen.add(key);
  }

  for (const spot of CAT_LAYOUT.wanderSpots) {
    assert(isOpenTile(OFFICE_OCCUPANCY, spot), `猫巡视点必须可通行: ${spot.x},${spot.y}`);
  }
  for (const sleepSpot of CAT_LAYOUT.sleepSpots) {
    assertInside(sleepSpot, "cat.sleep");
  }
  equal(getTileOccupancy(OFFICE_OCCUPANCY, CAT_LAYOUT.bowlTile).furnitureIds.includes("cat-bowl"), true);
  assert(
    CAT_LAYOUT.sleepSpots.some((tile) => tile.x === 3 && tile.y === 10),
    "猫床应是睡眠点"
  );

  for (const pushable of CAT_LAYOUT.pushables) {
    const placement = OFFICE_OCCUPANCY.furnitureById[pushable.furnitureId];
    assert(placement !== undefined && placement.kind === "decoration", "可推动物必须是摆件");
    assert(isOpenTile(OFFICE_OCCUPANCY, pushable.spot), "推东西的落点必须可站立");
    assert(
      getFootprintTiles(placement).some(
        (tile) =>
          Math.abs(tile.x - pushable.spot.x) + Math.abs(tile.y - pushable.spot.y) === 1
      ),
      "推东西的落点必须紧挨摆件"
    );
  }

  for (const destination of destinations) {
    const path = findCatPath(OFFICE_OCCUPANCY, initial, destination);
    assert(path !== null, `猫应能到达 ${destination.x},${destination.y}`);
    if (path.length > 0) {
      deepEqual(path[path.length - 1], destination);
      assertAdjacent([initial, ...path]);
    }
  }

  deepEqual(findCatPath(OFFICE_OCCUPANCY, initial, { x: 16, y: 0 }), null, "猫不能去界外");
});

test("地图：步行规划与家具锚点/遮挡数据", () => {
  const assistant = WORKSTATIONS.assistant;
  const startTile = EMPLOYEE_INITIAL_TILES.assistant;
  const start = { x: startTile.x, y: startTile.y, z: 0 };

  const walkPlan = planEmployeeWalk(
    OFFICE_OCCUPANCY,
    start,
    WORKSTATIONS.researcher.seat,
    "assistant",
    10_000
  );
  equal(walkPlan.kind, "unreachable", "不能把别人的座位当终点");

  const plan = planEmployeeWalk(OFFICE_OCCUPANCY, start, assistant.seat, "assistant", 10_000);
  assert(plan.kind === "walk", "从休息点去工位应返回 walk");
  equal(plan.kind, "walk");
  if (plan.kind === "walk") {
    equal(plan.walk.startedAt, 10_000);
    deepEqual(plan.walk.destination, assistant.seat);
    equal(plan.walk.path[plan.walk.path.length - 1]?.x, assistant.seat.x);
    equal(plan.walk.arrivalAt > 10_000, true);
  }

  const alreadyThere = planEmployeeWalk(OFFICE_OCCUPANCY, start, startTile, "assistant", 10_000);
  equal(alreadyThere.kind, "already-there");

  const blocked = planEmployeeWalk(
    OFFICE_OCCUPANCY,
    start,
    OFFICE_OCCUPANCY.furnitureById["desk-assistant"]!.position,
    "assistant",
    10_000
  );
  equal(blocked.kind, "unreachable");

  const catPlan = planCatWalk(
    OFFICE_OCCUPANCY,
    { x: CAT_LAYOUT.initialTile.x, y: CAT_LAYOUT.initialTile.y, z: 0 },
    CAT_LAYOUT.wanderSpots[0]!,
    5_000
  );
  equal(catPlan.kind, "walk");
  const catAtBowl = planCatWalk(
    OFFICE_OCCUPANCY,
    { x: CAT_LAYOUT.bowlTile.x, y: CAT_LAYOUT.bowlTile.y, z: 0 },
    CAT_LAYOUT.bowlTile,
    5_000
  );
  equal(catAtBowl.kind, "already-there");

  const desk = OFFICE_OCCUPANCY.furnitureById["desk-assistant"]!;
  deepEqual(getFurnitureAnchor(desk), { x: 4.5, y: 2 });
  deepEqual(getFurnitureFrontTile(desk), { x: 5, y: 2 });
  deepEqual(getFurnitureOcclusionEntry(desk), {
    id: "desk-assistant",
    x: 5,
    y: 2,
    z: 0
  });
  deepEqual(getFootprintTiles(desk), [
    { x: 4, y: 2 },
    { x: 5, y: 2 }
  ]);

  const chair = OFFICE_OCCUPANCY.furnitureById["chair-assistant"]!;
  deepEqual(getFurnitureAnchor(chair), { x: 5, y: 3 });
  deepEqual(getFurnitureOcclusionEntry(chair), { id: "chair-assistant", x: 5, y: 3, z: 0 });

  const duplicate: OfficeMap = {
    ...OFFICE_MAP,
    furniture: [desk, { ...desk }]
  };
  let threw = false;
  try {
    createOccupancy(duplicate);
  } catch {
    threw = true;
  }
  assert(threw, "重复家具 ID 应被占用构建器拒绝");
});
