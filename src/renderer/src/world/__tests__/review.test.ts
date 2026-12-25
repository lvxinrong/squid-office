import type { SessionEvent, SessionEventSource } from "../../../../shared/events";
import type { WorldSnapshot } from "../../../../shared/world";
import type { WorldScheduler } from "../scheduler";
import { createManualScheduler } from "../scheduler";
import { WORLD_TICK_MS, createWorldSimulation } from "../simulation";
import {
  MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE,
  createInitialWorldState,
  type WorldState
} from "../state";
import { reduceSessionEvent, turnIdentityKey } from "../reducer";
import { applySessionEventAt, replaySessionEvents } from "../replay";
import { assert, deepEqual, equal, same, test } from "./harness";
import { TEST_BASE_TIME, createControlledSource, makeEvent } from "./testUtils";

/**
 * Regressions for the first architecture review (Codex, V0.0-A).
 * D-01: a finished turn must stay terminal through signal.lost.
 * D-02: a previously ended/replaced turn can never reclaim the employee.
 * D-03: callbacks from an old simulation run must be inert.
 * D-04 replay tests live with the replay entry once it exists.
 */

const T0 = TEST_BASE_TIME;

function fresh(): WorldState {
  return createInitialWorldState({ now: T0, seed: 130, catEnabled: false });
}

function apply(state: WorldState, event: SessionEvent): WorldState {
  return reduceSessionEvent(state, event).state;
}

test("评审 D-01：finished 的终态经 signal.lost 后不能由 resumed/confirmation 复活", () => {
  let state = fresh();
  state = apply(
    state,
    makeEvent("assistant", 1, "agent.task.started", { turnId: "T1", timestamp: T0 + 1_000 })
  );
  state = apply(
    state,
    makeEvent("assistant", 2, "agent.task.finished", { turnId: "T1", timestamp: T0 + 2_000 })
  );
  const lost = reduceSessionEvent(
    state,
    makeEvent("assistant", 3, "agent.signal.lost", { timestamp: T0 + 3_000 })
  );
  assert(lost.accepted, "signal.lost 本身应被接受");
  state = lost.state;
  equal(state.snapshot.employees.assistant.sessionState, "unknown");
  equal(state.snapshot.employees.assistant.turnId, "T1");
  const before = state.snapshot;

  const resumed = reduceSessionEvent(
    state,
    makeEvent("assistant", 4, "agent.task.resumed", { turnId: "T1", timestamp: T0 + 4_000 })
  );
  assert(!resumed.accepted, "已结束的 T1 不能在 signal.lost 后通过 resumed 复活");
  same(resumed.state.snapshot, before, "拒绝复活不能改变世界快照");
  equal(resumed.state.snapshot.employees.assistant.sessionState, "unknown");

  const confirmation = reduceSessionEvent(
    state,
    makeEvent("assistant", 5, "agent.confirmation.requested", {
      turnId: "T1",
      timestamp: T0 + 5_000
    })
  );
  assert(!confirmation.accepted, "已结束的 T1 不能重新进入等待确认");
  same(confirmation.state.snapshot, before);

  const repeatedFinish = reduceSessionEvent(
    state,
    makeEvent("assistant", 6, "agent.task.finished", { turnId: "T1", timestamp: T0 + 6_000 })
  );
  assert(!repeatedFinish.accepted, "已结束的 T1 不能被重复 finished 重新激活");
  same(repeatedFinish.state.snapshot, before);

  const repeatedStart = reduceSessionEvent(
    state,
    makeEvent("assistant", 7, "agent.task.started", { turnId: "T1", timestamp: T0 + 7_000 })
  );
  assert(!repeatedStart.accepted, "已结束的 T1 不能通过 started 复活");
  same(repeatedStart.state.snapshot, before);
});

test("评审 D-01：已结束并失信号的会话仍允许合法新会话接管；其他员工不受影响", () => {
  let state = fresh();
  state = apply(
    state,
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "T1",
      sessionId: "session-a",
      timestamp: T0 + 1_000
    })
  );
  state = apply(
    state,
    makeEvent("assistant", 2, "agent.task.finished", {
      turnId: "T1",
      sessionId: "session-a",
      timestamp: T0 + 2_000
    })
  );
  state = apply(
    state,
    makeEvent("assistant", 3, "agent.signal.lost", {
      sessionId: "session-a",
      timestamp: T0 + 3_000
    })
  );
  const researcherBefore = state.snapshot.employees.researcher;
  equal(state.snapshot.employees.assistant.sessionState, "unknown");

  const takeover = reduceSessionEvent(
    state,
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "T2",
      sessionId: "session-b",
      timestamp: T0 + 4_000
    })
  );
  assert(takeover.accepted, "已结束且失信号的会话仍应由新会话合法接管");
  equal(takeover.state.snapshot.employees.assistant.sessionId, "session-b");
  equal(takeover.state.snapshot.employees.assistant.turnId, "T2");
  equal(takeover.state.snapshot.employees.assistant.sessionState, "working");
  same(takeover.state.snapshot.employees.researcher, researcherBefore);
  same(takeover.state.snapshot.employees.reviewer, state.snapshot.employees.reviewer);
});

test("评审 D-02：已结束/被替换的旧轮次不能通过新 seq 的 started 夺回员工", () => {
  let state = fresh();
  state = apply(
    state,
    makeEvent("assistant", 1, "agent.task.started", { turnId: "turn-10", timestamp: T0 + 1_000 })
  );
  state = apply(
    state,
    makeEvent("assistant", 2, "agent.task.finished", { turnId: "turn-10", timestamp: T0 + 2_000 })
  );
  // turn-2 is newer by arrival order even though it is lexically smaller.
  state = apply(
    state,
    makeEvent("assistant", 3, "agent.task.started", { turnId: "turn-2", timestamp: T0 + 3_000 })
  );
  const current = state.snapshot;
  equal(current.employees.assistant.turnId, "turn-2");

  const oldAgain = reduceSessionEvent(
    state,
    makeEvent("assistant", 4, "agent.task.started", { turnId: "turn-10", timestamp: T0 + 4_000 })
  );
  assert(!oldAgain.accepted, "已结束的旧轮次不能重新夺回员工");
  same(oldAgain.state.snapshot, current, "被拒绝的旧 started 不能改变快照");
  equal(oldAgain.state.snapshot.employees.assistant.turnId, "turn-2");
  equal(oldAgain.state.snapshot.employees.assistant.sessionState, "working");

  const finishNew = reduceSessionEvent(
    oldAgain.state,
    makeEvent("assistant", 5, "agent.task.finished", {
      turnId: "turn-2",
      timestamp: T0 + 5_000
    })
  );
  assert(finishNew.accepted, "当前合法轮次仍应正常结束");
  equal(finishNew.state.snapshot.employees.assistant.sessionState, "finished");
});

test("评审 D-02：跨会话旧轮次再次 started 不能覆盖已结束的新会话", () => {
  let state = fresh();
  state = apply(
    state,
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "T1",
      sessionId: "session-a",
      timestamp: T0 + 1_000
    })
  );
  state = apply(
    state,
    makeEvent("assistant", 2, "agent.task.finished", {
      turnId: "T1",
      sessionId: "session-a",
      timestamp: T0 + 2_000
    })
  );
  state = apply(
    state,
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "T2",
      sessionId: "session-b",
      timestamp: T0 + 3_000
    })
  );
  state = apply(
    state,
    makeEvent("assistant", 2, "agent.task.finished", {
      turnId: "T2",
      sessionId: "session-b",
      timestamp: T0 + 4_000
    })
  );
  const finishedB = state.snapshot;

  const oldA = reduceSessionEvent(
    state,
    makeEvent("assistant", 3, "agent.task.started", {
      turnId: "T1",
      sessionId: "session-a",
      timestamp: T0 + 5_000
    })
  );
  assert(!oldA.accepted, "旧 Session A 的旧轮次 T1 不能覆盖已结束的 Session B");
  same(oldA.state.snapshot, finishedB, "拒绝旧轮次不能改变当前快照和归属");
  equal(oldA.state.snapshot.employees.assistant.sessionId, "session-b");
  equal(oldA.state.snapshot.employees.assistant.turnId, "T2");
  equal(oldA.state.snapshot.employees.assistant.sessionState, "finished");

  const newA = reduceSessionEvent(
    oldA.state,
    makeEvent("assistant", 4, "agent.task.started", {
      turnId: "T3",
      sessionId: "session-a",
      timestamp: T0 + 6_000
    })
  );
  assert(newA.accepted, "从未出现过的合法新轮次 T3 仍可接管空闲角色");
  equal(newA.state.snapshot.employees.assistant.sessionId, "session-a");
  equal(newA.state.snapshot.employees.assistant.turnId, "T3");
  equal(newA.state.snapshot.employees.assistant.sessionState, "working");
});

test("评审 D-02：当前活动轮次的重复 started 幂等，不重置移动与快照", () => {
  let state = fresh();
  state = apply(
    state,
    makeEvent("assistant", 1, "agent.task.started", { turnId: "T1", timestamp: T0 + 1_000 })
  );
  const snapshot = state.snapshot;
  const motion = state.motions.assistant;
  assert(motion !== null, "started 后应在行走");

  const duplicate = reduceSessionEvent(
    state,
    makeEvent("assistant", 2, "agent.task.started", { turnId: "T1", timestamp: T0 + 1_500 })
  );
  assert(duplicate.accepted, "同一活动轮次的重复 started 应按幂等接受");
  same(duplicate.state.snapshot, snapshot, "重复 started 不能改变可见快照");
  same(duplicate.state.motions.assistant, motion, "重复 started 不能重置行走");
  equal(duplicate.state.snapshot.revision, snapshot.revision);
  equal(duplicate.state.snapshot.employees.assistant.sessionState, "working");

  // Losing the signal on the active turn and then receiving a duplicate
  // started must not silently revive it; only resumed/started-new-turn can.
  const lost = reduceSessionEvent(
    state,
    makeEvent("assistant", 3, "agent.signal.lost", { timestamp: T0 + 2_000 })
  );
  assert(lost.accepted, "活动轮次失信号应被接受");
  const lostSnapshot = lost.state.snapshot;
  equal(lostSnapshot.employees.assistant.sessionState, "unknown");
  const duplicateAfterLoss = reduceSessionEvent(
    lost.state,
    makeEvent("assistant", 4, "agent.task.started", { turnId: "T1", timestamp: T0 + 2_500 })
  );
  assert(duplicateAfterLoss.accepted, "同一活动轮次的重复 started 仍是幂等接受");
  same(duplicateAfterLoss.state.snapshot, lostSnapshot, "重复 started 不能把 unknown 改回 working");
  equal(duplicateAfterLoss.state.snapshot.employees.assistant.sessionState, "unknown");

  const resumedAfterLoss = reduceSessionEvent(
    duplicateAfterLoss.state,
    makeEvent("assistant", 5, "agent.task.resumed", {
      turnId: "T1",
      timestamp: T0 + 3_000
    })
  );
  assert(resumedAfterLoss.accepted, "活动轮次的幂等 started 之后仍应能通过 resumed 恢复");
  equal(resumedAfterLoss.state.snapshot.employees.assistant.sessionState, "working");
});

test("评审 D-03：旧 start 获得的 emit 在 stop/restart 后永久失效", () => {
  const scheduler = createManualScheduler(T0);
  const emits: Array<(event: SessionEvent) => void> = [];
  let cleanups = 0;
  const source: SessionEventSource = {
    source: "demo",
    start(emit) {
      emits.push(emit);
      return () => {
        cleanups += 1;
      };
    }
  };
  const world = createWorldSimulation({
    seed: 1,
    scheduler,
    eventSource: source,
    catEnabled: false
  });

  world.start();
  const emitA = emits[0];
  assert(emitA !== undefined);
  world.stop();
  world.start();
  const emitB = emits[1];
  assert(emitB !== undefined);
  equal(cleanups, 1);
  const before = world.getSnapshot();
  equal(before.revision, 0);

  emitA(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "old-turn",
      timestamp: scheduler.now()
    })
  );
  same(world.getSnapshot(), before, "旧 run 的 emit 必须完全失效");

  emitB(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "new-turn",
      timestamp: scheduler.now()
    })
  );
  const current = world.getSnapshot();
  equal(current.employees.assistant.sessionState, "working");
  equal(current.employees.assistant.turnId, "new-turn");
  assert(current.revision > before.revision);
  world.stop();
  equal(cleanups, 2);
});

test("评审 D-03：旧 run 的 tick 回调在 restart 后不能推进新 run", () => {
  const clock = createManualScheduler(T0);
  const intervals: Array<{ callback: () => void; active: boolean }> = [];
  // Intervals are recorded here and fired manually so an old callback can be
  // invoked even though the real scheduler would already have cancelled it.
  const scheduler: WorldScheduler = {
    now: () => clock.now(),
    setTimeout: (callback, delayMs) => clock.setTimeout(callback, delayMs),
    setInterval(callback) {
      const entry = { callback, active: true };
      intervals.push(entry);
      return () => {
        entry.active = false;
      };
    }
  };
  const handle: { emit: ((event: SessionEvent) => void) | null } = { emit: null };
  const source: SessionEventSource = {
    source: "demo",
    start(emit) {
      handle.emit = emit;
      return () => {
        if (handle.emit === emit) handle.emit = null;
      };
    }
  };
  const world = createWorldSimulation({
    seed: 3,
    scheduler,
    eventSource: source,
    catEnabled: false
  });
  world.start();
  const emitA = handle.emit;
  assert(emitA !== null);
  emitA(
    makeEvent("assistant", 1, "agent.task.started", { turnId: "T1", timestamp: clock.now() })
  );
  const afterStart = world.getSnapshot();
  equal(afterStart.employees.assistant.activity, "walking");
  world.stop();
  world.start();
  assert(handle.emit !== null);

  clock.advance(50); // time moves; active ticks are only fired manually below
  const oldCallback = intervals[0];
  const newCallback = intervals[1];
  assert(oldCallback !== undefined && newCallback !== undefined);
  oldCallback.callback();
  same(world.getSnapshot(), afterStart, "旧 run 的 tick 回调必须被忽略");
  newCallback.callback();
  assert(world.getSnapshot() !== afterStart, "新 run 的 tick 回调应正常推进");
  equal(world.getSnapshot().revision, afterStart.revision + 1);
  world.stop();
});

test("评审 D-03：同步回调里嵌套 stop/start 时 cleanup 仍属于正确的 run", () => {
  const scheduler = createManualScheduler(T0);
  const emits: Array<(event: SessionEvent) => void> = [];
  const cleanupCalls: number[] = [];
  let startCount = 0;
  const source: SessionEventSource = {
    source: "demo",
    start(emit) {
      startCount += 1;
      const runNumber = startCount;
      emits.push(emit);
      if (runNumber === 1) {
        // Synchronous emit happens before start() returns its cleanup.
        emit(
          makeEvent("assistant", 1, "agent.task.started", {
            turnId: "turn-sync",
            timestamp: scheduler.now()
          })
        );
      }
      return () => {
        cleanupCalls.push(runNumber);
      };
    }
  };
  const world = createWorldSimulation({
    seed: 6,
    scheduler,
    eventSource: source,
    catEnabled: false
  });
  let restarted = false;
  const unsubscribe = world.subscribe(() => {
    if (restarted) return;
    restarted = true;
    world.stop();
    world.start();
  });

  world.start();
  assert(restarted, "同步事件应通知订阅者并触发嵌套 stop/start");
  equal(startCount, 2);
  equal(world.getSnapshot().employees.assistant.sessionState, "working");
  equal(scheduler.pendingCount(), 1, "只应保留新 run 的 tick");

  const emitB = emits[1];
  assert(emitB !== undefined);
  emitB(
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "turn-sync",
      timestamp: scheduler.now()
    })
  );
  equal(world.getSnapshot().employees.assistant.sessionState, "waiting-confirmation");

  const oldEmit = emits[0];
  assert(oldEmit !== undefined);
  oldEmit(
    makeEvent("assistant", 3, "agent.task.resumed", {
      turnId: "turn-sync",
      timestamp: scheduler.now()
    })
  );
  equal(
    world.getSnapshot().employees.assistant.sessionState,
    "waiting-confirmation",
    "嵌套 restart 后旧 emit 不能再影响新 run"
  );

  world.stop();
  unsubscribe();
  equal(scheduler.pendingCount(), 0);
  deepEqual([...cleanupCalls].sort((a, b) => a - b), [1, 2]);
});

test("评审 D-03：start 抛错会回滚 tick，失败 run 的 emit 在重试后也失效", () => {
  const scheduler = createManualScheduler(T0);
  const emits: Array<(event: SessionEvent) => void> = [];
  let cleanups = 0;
  const source: SessionEventSource = {
    source: "demo",
    start(emit) {
      emits.push(emit);
      if (emits.length === 1) throw new Error("模拟事件源启动失败");
      return () => {
        cleanups += 1;
      };
    }
  };
  const world = createWorldSimulation({
    seed: 7,
    scheduler,
    eventSource: source,
    catEnabled: false
  });
  let threw = false;
  try {
    world.start();
  } catch {
    threw = true;
  }
  assert(threw, "事件源启动失败应把错误抛给调用方");
  equal(scheduler.pendingCount(), 0, "失败启动不能遗留 tick");
  const beforeRetry = world.getSnapshot();

  world.start();
  equal(scheduler.pendingCount(), 1);
  const emitFailed = emits[0];
  const emitRetry = emits[1];
  assert(emitFailed !== undefined && emitRetry !== undefined);
  emitFailed(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "failed-run-turn",
      timestamp: scheduler.now()
    })
  );
  same(world.getSnapshot(), beforeRetry, "失败 run 的 emit 在重试后必须失效");
  emitRetry(
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "retry-turn",
      timestamp: scheduler.now()
    })
  );
  equal(world.getSnapshot().employees.assistant.turnId, "retry-turn");
  equal(world.getSnapshot().employees.assistant.sessionState, "working");

  world.stop();
  equal(scheduler.pendingCount(), 0);
  equal(cleanups, 1);
});

test("评审 D-02：历史轮次记录有界（每员工 64 条），当前终态仍不可复活", () => {
  let state = fresh();
  let seq = 0;
  const totalTurns = MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE + 6;
  for (let turn = 1; turn <= totalTurns; turn += 1) {
    seq += 1;
    const started = reduceSessionEvent(
      state,
      makeEvent("assistant", seq, "agent.task.started", {
        turnId: `T-${turn}`,
        timestamp: T0 + seq * 1_000
      })
    );
    assert(started.accepted, `第 ${turn} 轮 started 应被接受`);
    state = started.state;
    seq += 1;
    const finished = reduceSessionEvent(
      state,
      makeEvent("assistant", seq, "agent.task.finished", {
        turnId: `T-${turn}`,
        timestamp: T0 + seq * 1_000
      })
    );
    assert(finished.accepted, `第 ${turn} 轮 finished 应被接受`);
    state = finished.state;
  }

  const lifecycle = state.turnLifecycles.assistant;
  equal(lifecycle.phase, "ended");
  equal(
    lifecycle.retiredTurnKeys.length,
    MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE,
    "历史轮次记录必须限制在常量规定的上限"
  );
  assert(
    lifecycle.retiredTurnKeys.includes(
      turnIdentityKey("demo", "assistant", "session-assistant", `T-${totalTurns}`)
    ),
    "最新结束的轮次必须留在历史中"
  );
  assert(
    !lifecycle.retiredTurnKeys.includes(
      turnIdentityKey("demo", "assistant", "session-assistant", "T-1")
    ),
    "超过上限后应淘汰最旧的历史 key"
  );

  const repeated = reduceSessionEvent(
    state,
    makeEvent("assistant", seq + 1, "agent.task.started", {
      turnId: `T-${totalTurns}`,
      timestamp: T0 + (seq + 1) * 1_000
    })
  );
  assert(!repeated.accepted, "当前已结束轮次必须在历史淘汰后仍保持终态");

  const nextTurn = reduceSessionEvent(
    repeated.state,
    makeEvent("assistant", seq + 2, "agent.task.started", {
      turnId: `T-${totalTurns + 1}`,
      timestamp: T0 + (seq + 2) * 1_000
    })
  );
  assert(nextTurn.accepted, "新轮次不受历史上限影响");
  equal(nextTurn.state.snapshot.employees.assistant.turnId, `T-${totalTurns + 1}`);
});

test("评审 D-04：逐事件推进保留等待确认前的移动；迟到事件不回拨世界时间", () => {
  const initial = createInitialWorldState({ now: 0, seed: 130, catEnabled: false });
  const events = [
    makeEvent("assistant", 1, "agent.task.started", { turnId: "T1", timestamp: 0 }),
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "T1",
      timestamp: 1_140
    })
  ];
  const replay = replaySessionEvents(initial, events, { until: 2_000 });
  for (const step of replay.steps) {
    assert(step.accepted, `回放事件应被接受: ${step.reason ?? ""}`);
  }
  equal(replay.state.now, 2_000);
  deepEqual(replay.snapshot.employees.assistant.position, { x: 4, y: 8, z: 0 });
  deepEqual(replay.snapshot.employees.assistant.tile, { x: 4, y: 8 });
  equal(replay.snapshot.employees.assistant.sessionState, "waiting-confirmation");
  equal(replay.snapshot.employees.assistant.activity, "waiting");
  equal(
    replay.snapshot.revision,
    2,
    "推进到事件时刻 + 应用事件应合并为一次 revision 变更"
  );
  equal(replay.snapshot.updatedAt, 1_140);

  // A late activity timestamp is applied at the current time, never before it.
  const late = applySessionEventAt(
    replay.state,
    makeEvent("assistant", 3, "agent.activity.observed", { timestamp: 500 })
  );
  assert(late.accepted, "迟到的合法事件仍按当前时间应用");
  equal(late.state.now, 2_000, "世界时间不能因迟到事件倒退");
  equal(late.state.snapshot.employees.assistant.lastActivityAt, 1_140);
  same(late.state.snapshot, replay.snapshot, "迟到事件没有可见变化时应复用快照");
});

test("评审 D-04：同一时间戳的事件按输入数组顺序应用", () => {
  const initial = createInitialWorldState({ now: 0, seed: 130, catEnabled: false });
  const started = makeEvent("assistant", 1, "agent.task.started", {
    turnId: "T1",
    timestamp: 0
  });
  const confirmation = makeEvent("assistant", 2, "agent.confirmation.requested", {
    turnId: "T1",
    timestamp: 500
  });
  const resumed = makeEvent("assistant", 3, "agent.task.resumed", {
    turnId: "T1",
    timestamp: 500
  });

  const confirmThenResume = replaySessionEvents(
    initial,
    [started, confirmation, resumed],
    { until: 500 }
  );
  assert(
    confirmThenResume.steps.every((step) => step.accepted),
    "同刻 confirmation→resumed 都应被接受"
  );
  equal(confirmThenResume.snapshot.employees.assistant.sessionState, "working");
  equal(confirmThenResume.snapshot.employees.assistant.activity, "walking");
  equal(confirmThenResume.state.now, 500);

  const resumeThenConfirm = replaySessionEvents(
    initial,
    [
      started,
      makeEvent("assistant", 2, "agent.task.resumed", {
        turnId: "T1",
        timestamp: 500
      }),
      makeEvent("assistant", 3, "agent.confirmation.requested", {
        turnId: "T1",
        timestamp: 500
      })
    ],
    { until: 500 }
  );
  assert(
    resumeThenConfirm.steps.every((step) => step.accepted),
    "同刻 resumed→confirmation 都应被接受"
  );
  equal(resumeThenConfirm.snapshot.employees.assistant.sessionState, "waiting-confirmation");
  equal(resumeThenConfirm.state.now, 500, "同一时间戳不应重复推进时间");
});

test("评审 D-04：带 tick 的事件回放与正常模拟逐事件、最终快照完全一致", () => {
  const start = TEST_BASE_TIME;
  const end = start + 8_000;
  const at = (offsetMs: number): number => start + offsetMs;
  const events: SessionEvent[] = [
    makeEvent("assistant", 1, "agent.task.started", { turnId: "T1", timestamp: at(0) }),
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "T1",
      timestamp: at(1_140)
    }),
    makeEvent("assistant", 3, "agent.task.resumed", {
      turnId: "T1",
      timestamp: at(1_610)
    }),
    makeEvent("assistant", 4, "agent.activity.observed", { timestamp: at(2_345) }),
    makeEvent("assistant", 5, "agent.task.finished", {
      turnId: "T1",
      timestamp: at(3_170)
    }),
    makeEvent("researcher", 1, "agent.task.started", { turnId: "R1", timestamp: at(3_650) }),
    makeEvent("reviewer", 1, "agent.task.started", { turnId: "V1", timestamp: at(4_120) }),
    makeEvent("researcher", 2, "agent.confirmation.requested", {
      turnId: "R1",
      timestamp: at(4_300)
    }),
    makeEvent("researcher", 3, "agent.task.resumed", {
      turnId: "R1",
      timestamp: at(4_890)
    }),
    makeEvent("reviewer", 2, "agent.signal.lost", { timestamp: at(5_000) }),
    makeEvent("reviewer", 3, "agent.task.resumed", {
      turnId: "V1",
      timestamp: at(5_400)
    }),
    makeEvent("assistant", 6, "agent.task.started", { turnId: "T2", timestamp: at(5_555) }),
    makeEvent("researcher", 4, "agent.task.finished", {
      turnId: "R1",
      result: "failed",
      timestamp: at(6_200)
    }),
    makeEvent("reviewer", 4, "agent.task.finished", {
      turnId: "V1",
      timestamp: at(7_000)
    }),
    makeEvent("assistant", 7, "agent.task.finished", {
      turnId: "T2",
      timestamp: at(7_500)
    })
  ];

  const scheduler = createManualScheduler(start);
  const source = createControlledSource();
  const world = createWorldSimulation({
    seed: 130,
    scheduler,
    eventSource: source,
    catEnabled: true,
    tickIntervalMs: WORLD_TICK_MS
  });
  world.start();
  const liveSteps: WorldSnapshot[] = [];
  for (const event of events) {
    const delta = event.timestamp - scheduler.now();
    assert(delta >= 0, "测试事件列表必须按时间升序排列");
    scheduler.advance(delta);
    source.emit(event);
    liveSteps.push(world.getSnapshot());
  }
  scheduler.advance(end - scheduler.now());
  const liveFinal = world.getSnapshot();
  world.stop();
  equal(scheduler.pendingCount(), 0);
  assert(liveSteps.length === events.length);

  const initial = createInitialWorldState({
    now: start,
    seed: 130,
    catEnabled: true
  });
  const replay = replaySessionEvents(initial, events, {
    tickIntervalMs: WORLD_TICK_MS,
    until: end
  });
  equal(replay.steps.length, events.length);
  for (let index = 0; index < events.length; index += 1) {
    const step = replay.steps[index];
    assert(step !== undefined);
    assert(step.accepted, `第 ${index} 个回放事件应被接受: ${step.reason ?? ""}`);
    deepEqual(step.snapshot, liveSteps[index], `第 ${index} 个事件后的快照不一致`);
  }
  deepEqual(
    replay.snapshot,
    liveFinal,
    "带 tick 的回放与正常模拟的最终快照（含 revision/updatedAt/猫）应完全一致"
  );
});
