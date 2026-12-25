import type { SessionEvent, SessionEventSource } from "../../../../shared/events";
import type {
  CatState,
  EmployeeActivity,
  SessionState,
  WorldSnapshot
} from "../../../../shared/world";
import { EMPLOYEE_IDS } from "../../../../shared/world";
import { createDemoWorld } from "../createDemoWorld";
import { createDemoSessionSource } from "../demoSessionSource";
import { REST_TILES, WORKSTATIONS } from "../layout";
import { createManualScheduler } from "../scheduler";
import { createWorldSimulation } from "../simulation";
import { assert, deepEqual, equal, same, test } from "./harness";
import {
  TEST_BASE_TIME,
  advanceInSteps,
  createControlledSource,
  makeEvent
} from "./testUtils";

const T0 = TEST_BASE_TIME;
const ALL_EVENT_TYPES: readonly SessionEvent["type"][] = [
  "agent.task.started",
  "agent.confirmation.requested",
  "agent.task.resumed",
  "agent.task.finished",
  "agent.activity.observed",
  "agent.signal.lost"
];
const ALL_SESSION_STATES: readonly SessionState[] = [
  "idle",
  "working",
  "waiting-confirmation",
  "finished",
  "unknown"
];
const ALL_ACTIVITIES: readonly EmployeeActivity[] = [
  "idle",
  "walking",
  "working",
  "waiting",
  "resting",
  "unknown"
];
const ALL_CAT_STATE_VALUES: readonly CatState[] = [
  "sleeping",
  "wandering",
  "eating",
  "watching-agents",
  "sitting-on-keyboard",
  "knocking-things-over",
  "ignoring-everyone"
];

function assertSnapshotInvariants(snapshot: WorldSnapshot): void {
  deepEqual(
    Object.keys(snapshot.employees).sort(),
    [...EMPLOYEE_IDS].sort(),
    "快照必须始终包含固定的三名员工"
  );

  for (const id of EMPLOYEE_IDS) {
    const employee = snapshot.employees[id];
    equal(employee.id, id);
    equal(employee.tile.x, Math.round(employee.position.x), `${id} tile.x 应等于取整后的位置`);
    equal(employee.tile.y, Math.round(employee.position.y), `${id} tile.y 应等于取整后的位置`);
    assert(
      employee.position.x >= 0 &&
        employee.position.x <= snapshot.map.columns - 1 &&
        employee.position.y >= 0 &&
        employee.position.y <= snapshot.map.rows - 1,
      `${id} 位置越出地图`
    );
    equal(
      employee.activity === "walking",
      employee.target !== null,
      `${id} 只有 walking 才允许有 target`
    );

    switch (employee.sessionState) {
      case "idle":
        equal(employee.activity, "idle");
        break;
      case "working":
        assert(
          employee.activity === "walking" || employee.activity === "working",
          `${id} working 事实下动作只能是 walking/working`
        );
        break;
      case "waiting-confirmation":
        equal(employee.activity, "waiting");
        break;
      case "finished":
        assert(
          employee.activity === "walking" || employee.activity === "resting",
          `${id} finished 下只能是走向休息区或 resting`
        );
        break;
      case "unknown":
        equal(employee.activity, "unknown");
        break;
    }

    if (employee.activity === "working") {
      deepEqual(employee.tile, WORKSTATIONS[id].seat);
      equal(employee.target, null);
    }
    if (employee.activity === "resting") {
      deepEqual(employee.tile, REST_TILES[id]);
      equal(employee.target, null);
    }
    if (employee.activity === "waiting" || employee.activity === "unknown") {
      equal(employee.target, null);
    }
    if (employee.sessionState !== "idle") {
      assert(employee.sessionId !== null, `${id} 非 idle 时应有 sessionId`);
      assert(employee.turnId !== null, `${id} 非 idle 时应有 turnId`);
      assert(employee.lastActivityAt !== null, `${id} 非 idle 时应有最近活动时间`);
    }
  }

  const cat = snapshot.cat;
  assert(ALL_CAT_STATE_VALUES.includes(cat.state), `未知猫态 ${cat.state}`);
  equal(cat.tile.x, Math.round(cat.position.x), "猫 tile.x 应等于取整后的位置");
  equal(cat.tile.y, Math.round(cat.position.y), "猫 tile.y 应等于取整后的位置");
  assert(
    cat.position.x >= 0 &&
      cat.position.x <= snapshot.map.columns - 1 &&
      cat.position.y >= 0 &&
      cat.position.y <= snapshot.map.rows - 1,
    "猫位置越出地图"
  );
  equal(
    cat.state === "wandering",
    cat.target !== null,
    "猫只应在 wandering（行走）时拥有 target"
  );
  if (cat.target !== null) {
    assert(
      cat.target.x >= 0 &&
        cat.target.x < snapshot.map.columns &&
        cat.target.y >= 0 &&
        cat.target.y < snapshot.map.rows,
      "猫的 target 越出地图"
    );
  }
}

test("订阅：发布先落新快照，重复事件/无变化 tick 不通知", () => {
  const scheduler = createManualScheduler(T0);
  const source = createControlledSource();
  const world = createWorldSimulation({
    seed: 1,
    scheduler,
    eventSource: source,
    catEnabled: false
  });
  const initial = world.getSnapshot();
  same(world.getSnapshot(), initial, "getSnapshot 在无变化时须返回同一对象");

  let notifications = 0;
  const observed: WorldSnapshot[] = [];
  const unsubscribe = world.subscribe(() => {
    notifications += 1;
    observed.push(world.getSnapshot());
  });
  world.start();

  const startedEvent = makeEvent("assistant", 1, "agent.task.started", {
    turnId: "turn-1",
    timestamp: scheduler.now()
  });
  source.emit(startedEvent);
  equal(notifications, 1, "一个 started 事件涉及多处变化也只发布一次");
  const startedSnapshot = world.getSnapshot();
  assert(startedSnapshot !== initial, "发布必须产生新的快照对象");
  same(observed[observed.length - 1], startedSnapshot, "监听器应读到已提交的新快照");
  equal(startedSnapshot.revision, initial.revision + 1);
  equal(initial.employees.assistant.sessionState, "idle", "旧快照保持不可变");
  equal(startedSnapshot.employees.assistant.sessionState, "working");

  // Same seq again: rejected, no new snapshot, no notification.
  source.emit(startedEvent);
  equal(notifications, 1);
  same(world.getSnapshot(), startedSnapshot);

  scheduler.advance(50);
  equal(notifications, 2, "tick 移动位置应只通知一次");
  const afterTick = world.getSnapshot();
  assert(afterTick !== startedSnapshot);
  equal(afterTick.revision, startedSnapshot.revision + 1);
  equal(afterTick.employees.assistant.activity, "walking");
  same(observed[observed.length - 1], afterTick);

  advanceInSteps(scheduler, 20_000, 50);
  const settled = world.getSnapshot();
  equal(settled.employees.assistant.activity, "working");
  const notificationsAtRest = notifications;
  const revisionAtRest = settled.revision;
  advanceInSteps(scheduler, 2_000, 50);
  equal(notifications, notificationsAtRest, "无变化 tick 不得通知订阅者");
  same(world.getSnapshot(), settled, "无变化 tick 必须复用同一快照对象");
  equal(world.getSnapshot().revision, revisionAtRest);

  unsubscribe();
  unsubscribe();
  source.emit(
    makeEvent("assistant", 2, "agent.activity.observed", { timestamp: scheduler.now() })
  );
  assert(
    world.getSnapshot().employees.assistant.lastActivityAt === scheduler.now(),
    "退订只影响通知，不阻止事件更新世界"
  );
  equal(notifications, notificationsAtRest, "退订后不再通知");
  world.stop();
});

test("生命周期：start/stop 幂等，停止会清理 tick 与事件源回调；外部订阅保留", () => {
  const scheduler = createManualScheduler(T0);
  const source = createControlledSource();
  const world = createWorldSimulation({
    seed: 2,
    scheduler,
    eventSource: source,
    catEnabled: false
  });
  world.stop();
  equal(source.stats.stops, 0, "未启动时 stop 不调用 source cleanup");

  world.start();
  world.start();
  equal(source.stats.starts, 1, "重复 start 不得重复启动事件源");
  equal(scheduler.pendingCount(), 1, "只应存在一个世界 tick");

  let notifications = 0;
  const unsubscribe = world.subscribe(() => {
    notifications += 1;
  });
  source.emit(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );
  equal(notifications, 1);

  world.stop();
  world.stop();
  equal(source.stats.stops, 1, "重复 stop 只执行一次 cleanup");
  equal(scheduler.pendingCount(), 0, "停止后不能遗留 tick 或 source 定时器");

  const stoppedSnapshot = world.getSnapshot();
  const stoppedRevision = stoppedSnapshot.revision;
  scheduler.advance(1_000);
  same(world.getSnapshot(), stoppedSnapshot, "停止后时间推进不应改变世界");
  equal(notifications, 1);

  source.emit(
    makeEvent("assistant", 2, "agent.task.finished", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );
  same(world.getSnapshot(), stoppedSnapshot, "停止后事件源发出的迟到事件被忽略");

  // A world subscriber stays registered across stop()/start(); its own
  // returned unsubscribe function remains the one lifecycle owner.
  world.start();
  equal(source.stats.starts, 2);
  equal(scheduler.pendingCount(), 1);
  source.emit(
    makeEvent("assistant", 2, "agent.task.finished", {
      turnId: "turn-1",
      timestamp: scheduler.now()
    })
  );
  equal(notifications, 2, "重启后既有订阅仍会收到新快照");
  equal(world.getSnapshot().employees.assistant.sessionState, "finished");
  assert(world.getSnapshot().revision > stoppedRevision);
  unsubscribe();
  world.stop();
  equal(scheduler.pendingCount(), 0);
});

test("生命周期：使用演示事件源时 stop 清空它创建的全部定时器", () => {
  const scheduler = createManualScheduler(T0);
  const world = createWorldSimulation({ seed: 130, scheduler });
  world.start();
  advanceInSteps(scheduler, 5_000, 50);
  assert(scheduler.pendingCount() > 1, "运行中应有 tick 与演示源定时器");
  world.stop();
  equal(scheduler.pendingCount(), 0);
  const frozen = world.getSnapshot();
  scheduler.advance(30_000);
  same(world.getSnapshot(), frozen, "演示源定时器已清理，停止后不得再变化");
});

test("事件源可替换：codex 来源通过同一 WorldSimulation 接口驱动世界", () => {
  const scheduler = createManualScheduler(T0);
  const handle: { emit: ((event: SessionEvent) => void) | null } = { emit: null };
  let starts = 0;
  let cleanups = 0;
  const source: SessionEventSource = {
    source: "codex",
    start(emit) {
      starts += 1;
      handle.emit = emit;
      return () => {
        cleanups += 1;
        handle.emit = null;
      };
    }
  };
  const world = createWorldSimulation({
    seed: 5,
    scheduler,
    eventSource: source,
    catEnabled: false
  });
  world.start();
  const emit = handle.emit;
  assert(emit !== null, "自定义事件源应收到 emit 回调");
  emit(
    makeEvent("reviewer", 1, "agent.task.started", {
      source: "codex",
      turnId: "codex-turn-1",
      timestamp: scheduler.now()
    })
  );
  equal(world.getSnapshot().employees.reviewer.sessionState, "working");
  equal(world.getSnapshot().employees.reviewer.sessionId, "session-reviewer");
  scheduler.advance(2_000);
  assert(
    world.getSnapshot().employees.reviewer.activity === "walking" ||
      world.getSnapshot().employees.reviewer.activity === "working",
    "员工应向工位移动或已到达"
  );
  advanceInSteps(scheduler, 10_000, 50);
  equal(world.getSnapshot().employees.reviewer.activity, "working");
  world.stop();
  equal(starts, 1);
  equal(cleanups, 1);
  equal(scheduler.pendingCount(), 0);
});

test("原子推进：一 tick 中多人变化只递增一次 revision、只通知一次", () => {
  const scheduler = createManualScheduler(T0);
  const source = createControlledSource();
  const world = createWorldSimulation({
    seed: 4,
    scheduler,
    eventSource: source,
    catEnabled: false
  });
  world.start();
  let notifications = 0;
  world.subscribe(() => {
    notifications += 1;
  });

  source.emit(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "turn-a",
      timestamp: scheduler.now()
    })
  );
  source.emit(
    makeEvent("researcher", 1, "agent.task.started", {
      turnId: "turn-r",
      timestamp: scheduler.now()
    })
  );
  equal(notifications, 2);
  const before = world.getSnapshot();
  equal(before.revision, 2);

  scheduler.advance(50);
  equal(notifications, 3, "两员工同时移动也只能通知一次");
  const after = world.getSnapshot();
  equal(after.revision, 3, "一 tick 只能递增一次 revision");
  assert(
    before.employees.assistant.position.x !== after.employees.assistant.position.x ||
      before.employees.assistant.position.y !== after.employees.assistant.position.y,
    "assistant 应移动"
  );
  assert(
    before.employees.researcher.position.x !== after.employees.researcher.position.x ||
      before.employees.researcher.position.y !== after.employees.researcher.position.y,
    "researcher 应移动"
  );

  advanceInSteps(scheduler, 15_000, 50);
  equal(world.getSnapshot().employees.assistant.activity, "working");
  equal(world.getSnapshot().employees.researcher.activity, "working");
  const settled = world.getSnapshot();
  const settledNotifications = notifications;
  advanceInSteps(scheduler, 2_000, 50);
  same(world.getSnapshot(), settled);
  equal(notifications, settledNotifications);
  world.stop();
});

function collectDemoSeries(seed: number, durationMs: number) {
  const scheduler = createManualScheduler(T0);
  const world = createWorldSimulation({ seed, scheduler });
  world.start();
  const snapshots: WorldSnapshot[] = [world.getSnapshot()];
  const sessionStates = new Set<SessionState>();
  const activities = new Set<EmployeeActivity>();
  const catStates = new Set<string>();
  const record = (snapshot: WorldSnapshot): void => {
    assertSnapshotInvariants(snapshot);
    for (const employee of Object.values(snapshot.employees)) {
      sessionStates.add(employee.sessionState);
      activities.add(employee.activity);
    }
    catStates.add(snapshot.cat.state);
  };
  record(world.getSnapshot());
  advanceInSteps(scheduler, durationMs, 50, () => {
    const snapshot = world.getSnapshot();
    snapshots.push(snapshot);
    record(snapshot);
  });
  world.stop();
  return { snapshots, sessionStates, activities, catStates, scheduler };
}

test("确定性：同 seed 两次演示世界推进得到逐 tick 相同的完整快照序列", () => {
  const first = collectDemoSeries(130, 60_000);
  const second = collectDemoSeries(130, 60_000);

  equal(first.snapshots.length, second.snapshots.length);
  for (let index = 0; index < first.snapshots.length; index += 1) {
    deepEqual(first.snapshots[index], second.snapshots[index], `第 ${index} 个快照不一致`);
  }
  equal(first.scheduler.pendingCount(), 0);
  equal(second.scheduler.pendingCount(), 0);

  for (const state of ALL_SESSION_STATES) {
    assert(first.sessionStates.has(state), `60 秒演示应出现会话态 ${state}`);
  }
  for (const activity of ALL_ACTIVITIES) {
    assert(first.activities.has(activity), `60 秒演示应出现员工动作 ${activity}`);
  }
  equal(first.catStates.size, 7, `演示 60 秒应经历七种猫态：${[...first.catStates].join(",")}`);
});

test("隔离：关闭猫再跑一次，员工快照序列与猫启用时逐 tick 完全相同", () => {
  const schedulerA = createManualScheduler(T0);
  const schedulerB = createManualScheduler(T0);
  const withCat = createWorldSimulation({ seed: 31, scheduler: schedulerA, catEnabled: true });
  const withoutCat = createWorldSimulation({
    seed: 31,
    scheduler: schedulerB,
    catEnabled: false
  });
  withCat.start();
  withoutCat.start();
  const initialCatWithout = withoutCat.getSnapshot().cat;
  const seenCatStates = new Set<string>([withCat.getSnapshot().cat.state]);

  for (let step = 0; step < 1_200; step += 1) {
    schedulerA.advance(50);
    schedulerB.advance(50);
    const a = withCat.getSnapshot();
    const b = withoutCat.getSnapshot();
    deepEqual(a.employees, b.employees, `第 ${step} tick 员工状态被猫影响`);
    seenCatStates.add(a.cat.state);
  }

  assert(seenCatStates.size > 1, "启用猫的世界里猫应发生状态变化");
  equal(withoutCat.getSnapshot().cat.state, "sleeping");
  same(
    withoutCat.getSnapshot().cat,
    initialCatWithout,
    "关闭猫时其快照对象保持初始引用"
  );
  assert(
    withCat.getSnapshot().revision !== withoutCat.getSnapshot().revision,
    "猫的 tick 只应影响使用猫的那一份世界快照"
  );
  withCat.stop();
  withoutCat.stop();
  equal(schedulerA.pendingCount(), 0);
  equal(schedulerB.pendingCount(), 0);
});

test("演示事件源：六类事件、连续 seq、可控时间、同 seed 完全一致并清理定时器", () => {
  const collect = (seed: number): SessionEvent[] => {
    const scheduler = createManualScheduler(T0);
    const events: SessionEvent[] = [];
    const source = createDemoSessionSource({ seed, scheduler });
    const cleanup = source.start((event) => events.push(event));
    advanceInSteps(scheduler, 45_000, 50);
    cleanup();
    cleanup();
    equal(scheduler.pendingCount(), 0);
    const countAtStop = events.length;
    scheduler.advance(10_000);
    equal(events.length, countAtStop, "cleanup 后事件源不得再发出事件");
    return events;
  };

  const events = collect(77);
  const again = collect(77);
  deepEqual(again, events, "同 seed 的演示事件流（含时间戳与 seq）必须一致");

  const types = new Set(events.map((event) => event.type));
  for (const type of ALL_EVENT_TYPES) {
    assert(types.has(type), `45 秒演示应包含事件 ${type}`);
  }
  for (const event of events) {
    equal(event.source, "demo");
    assert(
      event.agentId === "assistant" ||
        event.agentId === "researcher" ||
        event.agentId === "reviewer",
      "演示事件只能归属固定三名员工"
    );
    equal(event.sessionId, `demo-session-${event.agentId}`);
    assert(Number.isInteger(event.seq) && event.seq >= 1, "seq 必须为正整数");
  }
  for (let index = 1; index < events.length; index += 1) {
    assert(
      events[index]!.timestamp >= events[index - 1]!.timestamp,
      "演示事件时间戳不得倒退"
    );
  }

  const seqBySession = new Map<string, number[]>();
  for (const event of events) {
    const list = seqBySession.get(event.sessionId) ?? [];
    list.push(event.seq);
    seqBySession.set(event.sessionId, list);
  }
  equal(seqBySession.size, 3, "三个会话都要产生演示事件");
  for (const sequences of seqBySession.values()) {
    for (let index = 0; index < sequences.length; index += 1) {
      equal(sequences[index], index + 1, "同一会话 seq 必须从 1 开始连续递增");
    }
  }

  // Stopping and starting the same source continues its counters instead of
  // replaying seq 1 into a world whose cursor is already ahead.
  const restartScheduler = createManualScheduler(T0);
  const restartSource = createDemoSessionSource({ seed: 77, scheduler: restartScheduler });
  const restartedEvents: SessionEvent[] = [];
  const firstCleanup = restartSource.start((event) => restartedEvents.push(event));
  advanceInSteps(restartScheduler, 20_000, 50);
  firstCleanup();
  const beforeRestart = restartedEvents.length;
  const secondCleanup = restartSource.start((event) => restartedEvents.push(event));
  advanceInSteps(restartScheduler, 25_000, 50);
  secondCleanup();
  equal(restartScheduler.pendingCount(), 0);
  assert(restartedEvents.length > beforeRestart, "重启后应继续发出事件");
  const allBySession = new Map<string, number[]>();
  for (const event of restartedEvents) {
    const list = allBySession.get(event.sessionId) ?? [];
    list.push(event.seq);
    allBySession.set(event.sessionId, list);
  }
  for (const sequences of allBySession.values()) {
    for (let index = 0; index < sequences.length; index += 1) {
      equal(sequences[index], index + 1, "stop/start 后 seq 必须继续递增且不重复");
    }
  }
});

test("契约入口：createDemoWorld 提供初始快照、订阅与幂等的 start/stop", () => {
  const world = createDemoWorld({ seed: 130 });
  const snapshot = world.getSnapshot();
  same(world.getSnapshot(), snapshot);
  equal(snapshot.revision, 0);
  equal(snapshot.cat.state, "sleeping");
  equal(snapshot.employees.assistant.displayName, "院长助理");
  equal(snapshot.employees.researcher.displayName, "研发员");
  equal(snapshot.employees.reviewer.displayName, "审查员");
  assert(snapshot.map.furniture.length > 0, "快照应携带地图家具");

  const unsubscribe = world.subscribe(() => {});
  equal(typeof unsubscribe, "function");
  unsubscribe();
  unsubscribe();

  world.start();
  world.start();
  world.stop();
  world.stop();
  equal(world.getSnapshot().revision, 0, "同步 start/stop 不应让真实定时器提前执行");
  same(world.getSnapshot(), snapshot);
});
