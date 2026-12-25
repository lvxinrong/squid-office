import type { WorldSimulation } from "../../../../shared/simulation";
import type {
  CatState,
  EmployeeSnapshot,
  WorldSnapshot
} from "../../../../shared/world";
import { advanceCat, createInitialCatState } from "../cat";
import { CAT_LAYOUT } from "../layout";
import {
  createManualScheduler,
  type ManualScheduler
} from "../scheduler";
import { createWorldSimulation } from "../simulation";
import { createInitialWorldState } from "../state";
import { assert, deepEqual, equal, same, test } from "./harness";
import {
  TEST_BASE_TIME,
  advanceInSteps,
  cloneJson,
  createControlledSource,
  makeEvent
} from "./testUtils";

const T0 = TEST_BASE_TIME;
const ALL_CAT_STATES: readonly CatState[] = [
  "sleeping",
  "wandering",
  "eating",
  "watching-agents",
  "sitting-on-keyboard",
  "knocking-things-over",
  "ignoring-everyone"
];

function stepCatIndependently(stepMs: number, totalMs: number, seed: number) {
  const employees = createInitialWorldState({ now: T0, seed, catEnabled: true }).snapshot
    .employees;
  const initial = createInitialCatState(T0, seed);
  let snapshot = initial.snapshot;
  let runtime = initial.runtime;
  const seenStates: CatState[] = [snapshot.state];
  let elapsed = 0;

  while (elapsed < totalMs) {
    const delta = Math.min(stepMs, totalMs - elapsed);
    elapsed += delta;
    const next = advanceCat(snapshot, runtime, T0 + elapsed, employees);
    snapshot = next.snapshot;
    runtime = next.runtime;
    if (snapshot.state !== seenStates[seenStates.length - 1]) {
      seenStates.push(snapshot.state);
    }
  }
  return { snapshot, runtime, seenStates };
}

function advanceUntil(
  world: WorldSimulation,
  scheduler: ManualScheduler,
  predicate: (snapshot: WorldSnapshot) => boolean,
  maxSteps: number
): boolean {
  for (let step = 0; step < maxSteps; step += 1) {
    if (predicate(world.getSnapshot())) return true;
    scheduler.advance(50);
  }
  return predicate(world.getSnapshot());
}

test("猫：初始 sleeping、独立运行与同 seed 可复现", () => {
  const first = createInitialCatState(T0, 42);
  const second = createInitialCatState(T0, 42);
  deepEqual(first.snapshot, second.snapshot);
  deepEqual(first.runtime, second.runtime);
  equal(first.snapshot.state, "sleeping");
  equal(first.snapshot.target, null);
  deepEqual(first.snapshot.tile, CAT_LAYOUT.initialTile);
  deepEqual(first.snapshot.position, {
    x: CAT_LAYOUT.initialTile.x,
    y: CAT_LAYOUT.initialTile.y,
    z: 0
  });
  assert(first.runtime.stateUntil !== null && first.runtime.stateUntil > T0, "应有睡眠截止时间");

  const otherSeed = createInitialCatState(T0, 43);
  assert(
    otherSeed.runtime.rngState !== first.runtime.rngState ||
      otherSeed.runtime.stateUntil !== first.runtime.stateUntil,
    "不同 seed 应改变随机流"
  );
});

test("猫：同 seed 的随机决策与状态序列不随 tick 间隔变化", () => {
  const fine = stepCatIndependently(17, 120_000, 62);
  const coarse = stepCatIndependently(97, 120_000, 62);
  deepEqual(coarse.seenStates, fine.seenStates, "两种 tick 间隔应走过相同状态序列");
  deepEqual(coarse.snapshot, fine.snapshot, "同一模拟时刻的猫快照应一致");
  deepEqual(coarse.runtime, fine.runtime, "内部时钟/随机游标应一致");
  assert(fine.seenStates.includes("wandering"), "猫应醒来巡视");
  assert(fine.seenStates.includes("eating"), "猫应饿了去吃饭");
});

test("猫：演示世界（固定 seed 130）在 60 秒内经历全部七态", () => {
  const scheduler = createManualScheduler(T0);
  const world = createWorldSimulation({ seed: 130, scheduler });
  world.start();
  const seen = new Set<CatState>([world.getSnapshot().cat.state]);
  let catChanges = 0;
  let previousState = world.getSnapshot().cat.state;

  advanceInSteps(scheduler, 60_000, 50, () => {
    const state = world.getSnapshot().cat.state;
    seen.add(state);
    if (state !== previousState) {
      catChanges += 1;
      previousState = state;
    }
  });
  world.stop();

  assert(catChanges > 0, "猫应有状态变化");
  for (const state of ALL_CAT_STATES) {
    assert(seen.has(state), `演示 60 秒内应出现猫态 ${state}，实际 ${[...seen].join(",")}`);
  }
  equal(scheduler.pendingCount(), 0);
});

test("猫：无事件时自主运行不会替换员工快照（猫/员工状态隔离）", () => {
  const scheduler = createManualScheduler(T0);
  const source = createControlledSource();
  const world = createWorldSimulation({
    seed: 5,
    scheduler,
    eventSource: source,
    catEnabled: true
  });
  const initialEmployees = world.getSnapshot().employees;
  world.start();
  const seen = new Set<CatState>();
  advanceInSteps(scheduler, 60_000, 50, () => {
    seen.add(world.getSnapshot().cat.state);
  });
  world.stop();

  same(world.getSnapshot().employees, initialEmployees, "猫的 tick 不应替换员工记录");
  deepEqual(world.getSnapshot().employees, initialEmployees);
  for (const employee of Object.values(initialEmployees)) {
    equal(employee.sessionState, "idle");
    equal(employee.activity, "idle");
  }
  assert(seen.size >= 4, "没有员工工作时猫仍应自主切换多个状态");
  assert(seen.has("sleeping") && seen.has("wandering"), "猫应能睡觉与巡视");
  equal(scheduler.pendingCount(), 0);
});

test("猫：员工离开工作即停止监工并重选目标", () => {
  const scheduler = createManualScheduler(T0);
  const source = createControlledSource();
  const world = createWorldSimulation({
    seed: 62,
    scheduler,
    eventSource: source,
    catEnabled: true
  });
  world.start();
  source.emit(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );

  const startedWatching = advanceUntil(
    world,
    scheduler,
    (snapshot) => snapshot.cat.state === "watching-agents",
    1_200
  );
  assert(startedWatching, "猫应走到正在工作的工位旁开始监工");
  const watchingSnapshot = world.getSnapshot();
  equal(watchingSnapshot.employees.assistant.sessionState, "working");

  source.emit(
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );
  equal(world.getSnapshot().employees.assistant.sessionState, "waiting-confirmation");

  scheduler.advance(50);
  const afterLeave = world.getSnapshot();
  equal(afterLeave.employees.assistant.sessionState, "waiting-confirmation");
  equal(afterLeave.employees.assistant.activity, "waiting");
  assert(
    afterLeave.cat.state !== "watching-agents",
    "被观察员工离开工作后，猫必须在下一 tick 取消监工"
  );
  assert(
    afterLeave.cat.state === "wandering" ||
      afterLeave.cat.state === "ignoring-everyone" ||
      afterLeave.cat.state === "eating" ||
      afterLeave.cat.state === "sleeping" ||
      afterLeave.cat.state === "knocking-things-over",
    "猫应重新选择合法目标"
  );
  world.stop();
  equal(scheduler.pendingCount(), 0);
});

test("猫：趴键盘期间员工请求确认，员工保持等待且快照引用不被猫改动", () => {
  const scheduler = createManualScheduler(T0);
  const source = createControlledSource();
  const world = createWorldSimulation({
    seed: 62,
    scheduler,
    eventSource: source,
    catEnabled: true
  });
  world.start();
  source.emit(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );

  const reachedKeyboard = advanceUntil(
    world,
    scheduler,
    (snapshot) => snapshot.cat.state === "sitting-on-keyboard",
    1_400
  );
  assert(reachedKeyboard, "猫应监工后趴上键盘");
  assert(world.getSnapshot().employees.assistant.activity === "working", "员工应在工作");

  source.emit(
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );
  const waiting = world.getSnapshot();
  equal(waiting.employees.assistant.sessionState, "waiting-confirmation");
  equal(waiting.employees.assistant.activity, "waiting");
  equal(waiting.cat.state, "sitting-on-keyboard", "确认事件不改变猫");
  const waitingEmployee = waiting.employees.assistant;

  let catLeftKeyboard = false;
  for (let step = 0; step < 240; step += 1) {
    scheduler.advance(50);
    const snapshot = world.getSnapshot();
    same(
      snapshot.employees.assistant,
      waitingEmployee,
      "猫的 tick 不应替换等待确认的员工快照"
    );
    equal(snapshot.employees.assistant.sessionState, "waiting-confirmation");
    equal(snapshot.employees.assistant.activity, "waiting");
    if (snapshot.cat.state !== "sitting-on-keyboard") {
      catLeftKeyboard = true;
      break;
    }
  }
  assert(catLeftKeyboard, "猫应在键盘计时到期后离开");
  equal(world.getSnapshot().cat.state !== "sitting-on-keyboard", true);
  equal(world.getSnapshot().employees.assistant.sessionState, "waiting-confirmation");

  advanceInSteps(scheduler, 5_000, 50);
  const afterMoreCat = world.getSnapshot();
  same(afterMoreCat.employees.assistant, waitingEmployee, "猫继续活动也不能改变员工快照");
  equal(afterMoreCat.employees.assistant.sessionState, "waiting-confirmation");

  source.emit(
    makeEvent("assistant", 3, "agent.task.resumed", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );
  equal(world.getSnapshot().employees.assistant.sessionState, "working");
  world.stop();
  equal(scheduler.pendingCount(), 0);
});

test("猫：advanceCat 不修改输入，员工快照保持逐字节一致", () => {
  const state = createInitialWorldState({ now: T0, seed: 62, catEnabled: true });
  const employees = state.snapshot.employees;
  const employeeBefore: EmployeeSnapshot = employees.assistant;
  const initial = createInitialCatState(T0, 62);
  const snapshotBefore = cloneJson(initial.snapshot);
  const runtimeBefore = cloneJson(initial.runtime);
  const employeesBefore = cloneJson(employees);

  const next = advanceCat(
    initial.snapshot,
    initial.runtime,
    T0 + 120_000,
    employees
  );
  deepEqual(initial.snapshot, snapshotBefore, "advanceCat 不应修改入参快照");
  deepEqual(initial.runtime, runtimeBefore, "advanceCat 不应修改入参运行时");
  same(employees.assistant, employeeBefore, "员工快照对象必须原样保持");
  deepEqual(employees, employeesBefore, "员工集合必须原样保持");
  assert(next.snapshot.state !== "sleeping" || next.runtime.rngState !== initial.runtime.rngState);
});
