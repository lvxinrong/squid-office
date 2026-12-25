import type { SessionEvent } from "../../../../shared/events";
import { EMPLOYEE_IDS } from "../../../../shared/world";
import { advanceWorldState } from "../advance";
import { OFFICE_MAP, REST_TILES, WORKSTATIONS } from "../layout";
import { reduceSessionEvent } from "../reducer";
import {
  createInitialWorldState,
  employeeSnapshotsEqual,
  type WorldState
} from "../state";
import { assert, deepEqual, equal, same, test } from "./harness";
import { TEST_BASE_TIME, makeEvent } from "./testUtils";

const T0 = TEST_BASE_TIME;

function fresh(): WorldState {
  return createInitialWorldState({ now: T0, seed: 2026, catEnabled: false });
}

function apply(state: WorldState, event: SessionEvent): WorldState {
  return reduceSessionEvent(state, event).state;
}

test("初始世界：固定三名员工、独立位置、猫、地图与版本", () => {
  const state = fresh();
  const snapshot = state.snapshot;
  equal(snapshot.revision, 0);
  equal(snapshot.updatedAt, T0);
  same(snapshot.map, OFFICE_MAP);
  deepEqual(Object.keys(snapshot.employees).sort(), [...EMPLOYEE_IDS].sort());

  deepEqual(
    EMPLOYEE_IDS.map((id) => snapshot.employees[id].displayName),
    ["院长助理", "研发员", "审查员"]
  );
  const positions = new Set<string>();
  for (const id of EMPLOYEE_IDS) {
    const employee = snapshot.employees[id];
    equal(employee.sessionState, "idle");
    equal(employee.activity, "idle");
    equal(employee.sessionId, null);
    equal(employee.turnId, null);
    equal(employee.target, null);
    equal(employee.lastActivityAt, null);
    equal(employee.position.z, 0);
    deepEqual(employee.tile, { x: employee.position.x, y: employee.position.y });
    assert(employee.displayName.length > 0 && employee.title.length > 0, "员工身份信息缺失");
    positions.add(`${employee.tile.x},${employee.tile.y}`);
  }
  equal(positions.size, 3, "三名员工初始位置必须不同");
  equal(new Set(EMPLOYEE_IDS.map((id) => snapshot.employees[id])).size, 3);

  equal(snapshot.cat.state, "sleeping");
  equal(snapshot.cat.target, null);
  deepEqual(snapshot.cat.tile, { x: 2, y: 8 });
  equal(state.motions.assistant, null);
  equal(state.catEnabled, false);
});

test("事件：started 进入行走，到达工位后变为 working（revision 每次 +1）", () => {
  const state = fresh();
  const startAt = T0 + 1_000;
  const started = reduceSessionEvent(
    state,
    makeEvent("researcher", 1, "agent.task.started", {
      turnId: "turn-r",
      timestamp: startAt
    })
  );
  assert(started.accepted && started.reason === null, "started 应被接受");
  equal(started.state.snapshot.revision, 1);
  equal(started.state.snapshot.updatedAt, startAt);

  const before = state.snapshot;
  const after = started.state.snapshot;
  const employee = after.employees.researcher;
  equal(employee.sessionState, "working");
  equal(employee.activity, "walking");
  equal(employee.sessionId, "session-researcher");
  equal(employee.turnId, "turn-r");
  equal(employee.lastActivityAt, startAt);
  deepEqual(employee.target, WORKSTATIONS.researcher.seat);
  assert(
    !employeeSnapshotsEqual(employee, before.employees.researcher),
    "started 后员工快照必须变化"
  );
  same(after.employees.assistant, before.employees.assistant, "其他员工不应变化");
  same(after.employees.reviewer, before.employees.reviewer, "其他员工不应变化");
  deepEqual(state.snapshot, before, "reducer 不能修改输入状态");

  const motion = started.state.motions.researcher;
  assert(motion !== null, "started 应生成一段行走");
  equal(motion.purpose, "workstation");
  const arrival = motion.walk.arrivalAt;
  assert(arrival > startAt, "到达时间必须晚于出发时间");

  const beforeArrival = advanceWorldState(started.state, arrival - 1);
  equal(beforeArrival.snapshot.employees.researcher.activity, "walking");
  equal(beforeArrival.snapshot.employees.researcher.sessionState, "working");

  const arrived = advanceWorldState(started.state, arrival);
  const atDesk = arrived.snapshot.employees.researcher;
  equal(atDesk.sessionState, "working");
  equal(atDesk.activity, "working");
  equal(atDesk.target, null);
  deepEqual(atDesk.tile, WORKSTATIONS.researcher.seat);
  deepEqual(atDesk.position, {
    x: WORKSTATIONS.researcher.seat.x,
    y: WORKSTATIONS.researcher.seat.y,
    z: 0
  });
  equal(atDesk.facing, WORKSTATIONS.researcher.facing);
  equal(arrived.motions.researcher, null);
  equal(arrived.snapshot.revision, 2, "一次到达推进只能让 revision 递增一次");

  // A no-op advance keeps the same immutable snapshot identity.
  const idleAdvance = advanceWorldState(arrived, arrival + 10_000);
  same(idleAdvance.snapshot, arrived.snapshot, "无变化推进必须复用快照对象");
});

test("事件：等待确认时停在原地，observed 不清除等待，resumed 后继续走到工位", () => {
  const startAt = T0 + 1_000;
  let state = apply(
    fresh(),
    makeEvent("assistant", 1, "agent.task.started", { turnId: "turn-a", timestamp: startAt })
  );
  const partial = advanceWorldState(state, startAt + 400);
  equal(partial.snapshot.employees.assistant.activity, "walking");
  assert(partial.motions.assistant !== null, "应在行走途中");

  const stoppedPosition = { ...partial.snapshot.employees.assistant.position };
  const confirmed = reduceSessionEvent(
    partial,
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "turn-a",
      timestamp: startAt + 500
    })
  );
  assert(confirmed.accepted, "confirmation.requested 应被接受");
  state = confirmed.state;
  const waiting = state.snapshot.employees.assistant;
  equal(waiting.sessionState, "waiting-confirmation");
  equal(waiting.activity, "waiting");
  equal(waiting.target, null);
  deepEqual(waiting.position, stoppedPosition);
  equal(waiting.turnId, "turn-a");
  equal(state.motions.assistant, null);
  same(
    state.snapshot.employees.researcher,
    partial.snapshot.employees.researcher,
    "等待确认不能影响同事"
  );

  const later = advanceWorldState(state, startAt + 6_000);
  same(later.snapshot, state.snapshot, "等待期间没有视觉变化时快照应保持稳定");
  deepEqual(later.snapshot.employees.assistant.position, stoppedPosition);
  equal(later.snapshot.employees.assistant.activity, "waiting");
  equal(later.snapshot.employees.assistant.sessionState, "waiting-confirmation");

  // Observed activity updates the timestamp but keeps the waiting fact.
  const observed = reduceSessionEvent(
    later,
    makeEvent("assistant", 3, "agent.activity.observed", {
      timestamp: startAt + 6_500
    })
  );
  assert(observed.accepted, "activity.observed 应被接受");
  state = observed.state;
  equal(state.snapshot.employees.assistant.sessionState, "waiting-confirmation");
  equal(state.snapshot.employees.assistant.activity, "waiting");
  equal(state.snapshot.employees.assistant.lastActivityAt, startAt + 6_500);
  const observedSnapshot = state.snapshot;

  // A newer seq with the same timestamp is accepted but changes nothing
  // visible: the snapshot object/revision stay identical.
  const sameObserved = reduceSessionEvent(
    state,
    makeEvent("assistant", 4, "agent.activity.observed", {
      timestamp: startAt + 6_500
    })
  );
  assert(sameObserved.accepted, "重复语义的活动观察仍应被接受");
  same(sameObserved.state.snapshot, observedSnapshot);
  equal(sameObserved.state.snapshot.revision, observedSnapshot.revision);

  const resumed = reduceSessionEvent(
    sameObserved.state,
    makeEvent("assistant", 5, "agent.task.resumed", {
      turnId: "turn-a",
      timestamp: startAt + 7_000
    })
  );
  assert(resumed.accepted, "resumed 应被接受");
  state = resumed.state;
  const working = state.snapshot.employees.assistant;
  equal(working.sessionState, "working");
  equal(working.activity, "walking");
  deepEqual(working.position, stoppedPosition, "恢复后必须从停下时的位置继续");
  deepEqual(working.target, WORKSTATIONS.assistant.seat);
  equal(state.snapshot.revision, observedSnapshot.revision + 1);
  const motion = state.motions.assistant;
  assert(motion !== null, "恢复后应重新有行动目标");
  const arrived = advanceWorldState(state, motion.walk.arrivalAt);
  equal(arrived.snapshot.employees.assistant.activity, "working");
  deepEqual(arrived.snapshot.employees.assistant.tile, WORKSTATIONS.assistant.seat);
});

test("事件：行走途中 finished 会使旧工位到达失效，最终在休息点 resting", () => {
  const startAt = T0 + 1_000;
  const started = reduceSessionEvent(
    fresh(),
    makeEvent("researcher", 1, "agent.task.started", {
      turnId: "turn-r",
      timestamp: startAt
    })
  );
  assert(started.accepted, "started 应被接受");
  const oldMotion = started.state.motions.researcher;
  assert(oldMotion !== null, "应有去工位的运动");
  const oldArrival = oldMotion.walk.arrivalAt;
  const seat = WORKSTATIONS.researcher.seat;

  const midAt = startAt + 200;
  const mid = advanceWorldState(started.state, midAt);
  equal(mid.snapshot.employees.researcher.activity, "walking");
  assert(
    mid.snapshot.employees.researcher.position.x !== Math.round(mid.snapshot.employees.researcher.position.x) ||
      mid.snapshot.employees.researcher.position.y !== Math.round(mid.snapshot.employees.researcher.position.y),
    "中途位置应为连续等距坐标（非整数）"
  );

  const finishAt = midAt + 50;
  const finished = reduceSessionEvent(
    mid,
    makeEvent("researcher", 2, "agent.task.finished", {
      turnId: "turn-r",
      timestamp: finishAt
    })
  );
  assert(finished.accepted, "finished 应被接受");
  const afterFinish = finished.state.snapshot.employees.researcher;
  equal(afterFinish.sessionState, "finished");
  equal(afterFinish.activity, "walking", "去休息区的路上 action 是 walking");
  deepEqual(afterFinish.target, REST_TILES.researcher);
  deepEqual(afterFinish.position, mid.snapshot.employees.researcher.position);

  assert(oldArrival > finishAt, "测试需要旧到达时间晚于结束时间");
  const atOldArrival = advanceWorldState(finished.state, oldArrival);
  const oldArrivalEmployee = atOldArrival.snapshot.employees.researcher;
  equal(oldArrivalEmployee.sessionState, "finished");
  assert(
    oldArrivalEmployee.activity === "resting" || oldArrivalEmployee.activity === "walking",
    "旧到达回调不能把员工改回 working"
  );
  assert(
    oldArrivalEmployee.tile.x !== seat.x || oldArrivalEmployee.tile.y !== seat.y,
    "员工不能因为旧的到达而坐在工位"
  );

  const final = advanceWorldState(finished.state, T0 + 60_000).snapshot.employees.researcher;
  equal(final.sessionState, "finished");
  equal(final.activity, "resting");
  equal(final.target, null);
  deepEqual(final.tile, REST_TILES.researcher);
  equal(final.facing, "ne");
});

test("事件：重复/倒退序号、未知身份与非法事件被忽略", () => {
  const initial = fresh();
  const startedEvent = makeEvent("assistant", 1, "agent.task.started", {
    turnId: "turn-a",
    timestamp: T0 + 1_000
  });
  const first = reduceSessionEvent(initial, startedEvent);
  assert(first.accepted, "started 应被接受");
  const afterStart = first.state;
  const startSnapshot = afterStart.snapshot;

  const duplicate = reduceSessionEvent(afterStart, startedEvent);
  assert(!duplicate.accepted, "同 seq 重复事件必须被忽略");
  equal(duplicate.reason, "duplicate-sequence");
  same(duplicate.state, afterStart, "重复事件不应产生新状态");
  same(duplicate.state.snapshot, startSnapshot);

  const regressed = reduceSessionEvent(
    afterStart,
    makeEvent("assistant", 0, "agent.activity.observed", { timestamp: T0 + 2_000 })
  );
  assert(!regressed.accepted, "倒退 seq 必须被忽略");
  equal(regressed.reason, "stale-sequence");
  same(regressed.state, afterStart);
  same(regressed.state.snapshot, startSnapshot);

  const advanced = reduceSessionEvent(
    afterStart,
    makeEvent("assistant", 3, "agent.activity.observed", { timestamp: T0 + 3_000 })
  );
  assert(advanced.accepted, "更大的 seq 应被接受");
  const afterAdvanced = advanced.state;
  same(afterStart.snapshot.employees.assistant, startSnapshot.employees.assistant, "旧快照保持不变");
  equal(afterAdvanced.snapshot.revision, startSnapshot.revision + 1);
  equal(afterAdvanced.snapshot.employees.assistant.lastActivityAt, T0 + 3_000);

  const stale = reduceSessionEvent(
    afterAdvanced,
    makeEvent("assistant", 2, "agent.activity.observed", { timestamp: T0 + 2_500 })
  );
  assert(!stale.accepted, "中间 seq 迟到也必须被忽略");
  equal(stale.reason, "stale-sequence");
  same(stale.state, afterAdvanced);

  const replayOld = reduceSessionEvent(afterAdvanced, startedEvent);
  assert(!replayOld.accepted, "更早的 seq 即使内容不同也必须被忽略");
  equal(replayOld.reason, "stale-sequence");

  const unknown = reduceSessionEvent(
    afterAdvanced,
    makeEvent("assistant", 4, "agent.activity.observed", {
      agentId: "intruder",
      timestamp: T0 + 4_000
    })
  );
  assert(!unknown.accepted, "未知身份不得进入世界");
  equal(unknown.reason, "unknown-employee");
  same(unknown.state, afterAdvanced, "未知身份不能改动世界状态");
  deepEqual(Object.keys(unknown.state.snapshot.employees).sort(), [...EMPLOYEE_IDS].sort());
  equal(unknown.state.snapshot.employees.assistant.sessionState, "working");

  const invalid = reduceSessionEvent(
    afterAdvanced,
    makeEvent("assistant", 4, "agent.task.finished", {
      turnId: "",
      timestamp: T0 + 5_000
    })
  );
  assert(!invalid.accepted, "空 turnId 的结束事件非法");
  equal(invalid.reason, "invalid-event");
  same(invalid.state, afterAdvanced, "非法事件不应消耗该会话的 seq");

  const stillFree = reduceSessionEvent(
    afterAdvanced,
    makeEvent("assistant", 4, "agent.activity.observed", { timestamp: T0 + 5_000 })
  );
  assert(stillFree.accepted, "非法事件之后的合法 seq 仍应被接受");
  equal(stillFree.state.snapshot.employees.assistant.lastActivityAt, T0 + 5_000);

  // Another employee may reuse seq 1: sequence cursors are per session.
  const other = reduceSessionEvent(
    afterAdvanced,
    makeEvent("researcher", 1, "agent.task.started", {
      turnId: "turn-r",
      timestamp: T0 + 4_000
    })
  );
  assert(other.accepted, "不同员工的相同 seq 必须互不影响");
  equal(other.state.snapshot.employees.researcher.sessionState, "working");
  equal(other.state.snapshot.employees.assistant.sessionState, "working");
});

test("事件：signal.lost 显示未知，observed 只更新时间，resumed 重新同步", () => {
  const startAt = T0 + 1_000;
  let state = apply(
    fresh(),
    makeEvent("assistant", 1, "agent.task.started", { turnId: "turn-a", timestamp: startAt })
  );
  state = advanceWorldState(state, startAt + 400);
  const beforeLost = state.snapshot.employees.assistant;
  const lost = reduceSessionEvent(
    state,
    makeEvent("assistant", 2, "agent.signal.lost", { timestamp: startAt + 500 })
  );
  assert(lost.accepted, "signal.lost 应被接受");
  state = lost.state;
  const unknown = state.snapshot.employees.assistant;
  equal(unknown.sessionState, "unknown");
  equal(unknown.activity, "unknown");
  equal(unknown.turnId, "turn-a", "信号丢失应保留已知轮次");
  equal(unknown.lastActivityAt, beforeLost.lastActivityAt, "signal.lost 不算活动");
  deepEqual(unknown.position, beforeLost.position);
  equal(unknown.target, null);
  equal(state.motions.assistant, null);

  const observed = reduceSessionEvent(
    state,
    makeEvent("assistant", 3, "agent.activity.observed", { timestamp: startAt + 900 })
  );
  assert(observed.accepted, "observed 应被接受");
  state = observed.state;
  equal(state.snapshot.employees.assistant.sessionState, "unknown");
  equal(state.snapshot.employees.assistant.activity, "unknown");
  equal(state.snapshot.employees.assistant.lastActivityAt, startAt + 900);
  equal(state.snapshot.employees.assistant.target, null);

  const resumed = reduceSessionEvent(
    state,
    makeEvent("assistant", 4, "agent.task.resumed", {
      turnId: "turn-a",
      timestamp: startAt + 1_200
    })
  );
  assert(resumed.accepted, "同轮次 resumed 可以从未知状态重新同步");
  state = resumed.state;
  equal(state.snapshot.employees.assistant.sessionState, "working");
  equal(state.snapshot.employees.assistant.activity, "walking");
  deepEqual(state.snapshot.employees.assistant.target, WORKSTATIONS.assistant.seat);
  assert(state.motions.assistant !== null, "重新同步后继续去工位");
});

test("事件：新轮次覆盖旧轮次，旧轮次的迟到结束/确认/恢复均被拒绝", () => {
  const state1 = apply(
    fresh(),
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "turn-a",
      timestamp: T0 + 1_000
    })
  );
  const oldWalk = state1.motions.assistant;
  assert(oldWalk !== null, "第一轮应有步行");
  const state2 = apply(
    state1,
    makeEvent("assistant", 2, "agent.task.started", {
      turnId: "turn-b",
      timestamp: T0 + 1_500
    })
  );
  equal(state2.snapshot.employees.assistant.turnId, "turn-b");
  equal(state2.snapshot.employees.assistant.sessionState, "working");
  assert(state2.motions.assistant !== null, "新轮次要有新行动");
  assert(state2.motions.assistant !== oldWalk, "旧轮次的行动必须失效");
  equal(state2.motions.assistant.walk.startedAt, T0 + 1_500);

  for (const [seq, type] of [
    [3, "agent.task.finished"],
    [4, "agent.confirmation.requested"],
    [5, "agent.task.resumed"]
  ] as const) {
    const late = reduceSessionEvent(
      state2,
      makeEvent("assistant", seq, type, {
        turnId: "turn-a",
        timestamp: T0 + 2_000 + seq
      })
    );
    assert(!late.accepted, `${type} 的旧 turnId 必须被拒绝`);
    equal(late.reason, "turn-mismatch");
    same(late.state.snapshot, state2.snapshot, "旧轮次事件不能改动快照");
    equal(late.state.snapshot.employees.assistant.turnId, "turn-b");
    equal(late.state.snapshot.employees.assistant.sessionState, "working");
  }

  let latest = state2;

  const finished = reduceSessionEvent(
    latest,
    makeEvent("assistant", 6, "agent.task.finished", {
      turnId: "turn-b",
      result: "failed",
      timestamp: T0 + 3_000
    })
  );
  assert(finished.accepted, "当前轮次 finished 应被接受（failed 也显示 finished）");
  latest = finished.state;
  equal(latest.snapshot.employees.assistant.sessionState, "finished");
  equal(latest.snapshot.employees.assistant.turnId, "turn-b");

  const repeatedFinish = reduceSessionEvent(
    latest,
    makeEvent("assistant", 7, "agent.task.finished", {
      turnId: "turn-b",
      timestamp: T0 + 3_500
    })
  );
  assert(!repeatedFinish.accepted, "已结束轮次再次 finished 不应重新进入动作");
  equal(repeatedFinish.reason, "invalid-transition");
  same(repeatedFinish.state.snapshot, latest.snapshot);

  const resumedAfterFinish = reduceSessionEvent(
    repeatedFinish.state,
    makeEvent("assistant", 8, "agent.task.resumed", {
      turnId: "turn-b",
      timestamp: T0 + 3_600
    })
  );
  assert(!resumedAfterFinish.accepted, "已结束轮次不能 resumed");
  equal(resumedAfterFinish.reason, "invalid-transition");
});

test("隔离：不同员工的会话、状态与快照互不串线", () => {
  let state = apply(
    fresh(),
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "turn-a",
      timestamp: T0 + 1_000
    })
  );
  const afterAssistantStart = state.snapshot;

  const researcherStart = reduceSessionEvent(
    state,
    makeEvent("researcher", 1, "agent.task.started", {
      turnId: "turn-r",
      timestamp: T0 + 1_000
    })
  );
  assert(researcherStart.accepted, "另一位员工可用相同 seq 开始");
  state = researcherStart.state;
  same(
    state.snapshot.employees.assistant,
    afterAssistantStart.employees.assistant,
    "researcher 的事件不能改动 assistant 的快照对象"
  );
  same(state.snapshot.employees.reviewer, afterAssistantStart.employees.reviewer);
  equal(state.snapshot.employees.researcher.sessionState, "working");

  const assistantWaiting = reduceSessionEvent(
    state,
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "turn-a",
      timestamp: T0 + 1_500
    })
  );
  assert(assistantWaiting.accepted, "assistant confirmation 应被接受");
  state = assistantWaiting.state;
  same(
    state.snapshot.employees.researcher,
    researcherStart.state.snapshot.employees.researcher,
    "assistant 的事件不能改动 researcher 的快照对象"
  );

  const researcherFinished = reduceSessionEvent(
    state,
    makeEvent("researcher", 2, "agent.task.finished", {
      turnId: "turn-r",
      timestamp: T0 + 2_000
    })
  );
  assert(researcherFinished.accepted, "researcher finished 应被接受");
  state = researcherFinished.state;
  equal(state.snapshot.employees.researcher.sessionState, "finished");
  same(
    state.snapshot.employees.assistant,
    assistantWaiting.state.snapshot.employees.assistant,
    "researcher 的事件不能改动正在等待的 assistant"
  );
  equal(state.snapshot.employees.assistant.sessionState, "waiting-confirmation");
  equal(state.snapshot.employees.reviewer.sessionState, "idle");

  // Their walks stay independent: assistant resumes and moves while researcher rests.
  const resumed = reduceSessionEvent(
    state,
    makeEvent("assistant", 3, "agent.task.resumed", {
      turnId: "turn-a",
      timestamp: T0 + 2_500
    })
  );
  assert(resumed.accepted, "assistant resumed 应被接受");
  const partial = advanceWorldState(resumed.state, T0 + 3_000);
  equal(partial.snapshot.employees.assistant.activity, "walking");
  equal(partial.snapshot.employees.researcher.activity, "resting");
  equal(partial.snapshot.employees.reviewer.activity, "idle");
});

test("身份：会话绑定、结束后换会话以及旧会话迟到事件", () => {
  let state = fresh();
  const finishWithoutStart = reduceSessionEvent(
    state,
    makeEvent("assistant", 1, "agent.task.finished", {
      turnId: "turn-1",
      timestamp: T0 + 1_000
    })
  );
  assert(!finishWithoutStart.accepted, "没有当前轮次时 finished 被拒绝");
  equal(finishWithoutStart.reason, "turn-mismatch");
  equal(finishWithoutStart.state.owners.assistant, null, "被拒绝的首个事件不能认领会话");
  equal(finishWithoutStart.state.snapshot.employees.assistant.sessionId, null);

  state = apply(
    finishWithoutStart.state,
    makeEvent("assistant", 2, "agent.task.started", {
      turnId: "turn-a",
      sessionId: "session-a",
      timestamp: T0 + 2_000
    })
  );
  equal(state.snapshot.employees.assistant.sessionId, "session-a");
  equal(state.owners.assistant?.sessionId, "session-a");
  equal(state.snapshot.employees.assistant.turnId, "turn-a");

  const otherSessionWhileWorking = reduceSessionEvent(
    state,
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "turn-b",
      sessionId: "session-b",
      timestamp: T0 + 2_500
    })
  );
  assert(!otherSessionWhileWorking.accepted, "工作未结束时不能换会话接管");
  equal(otherSessionWhileWorking.reason, "session-mismatch");
  same(otherSessionWhileWorking.state.snapshot, state.snapshot);
  equal(otherSessionWhileWorking.state.snapshot.employees.assistant.sessionId, "session-a");

  state = apply(
    state,
    makeEvent("assistant", 3, "agent.task.finished", {
      turnId: "turn-a",
      sessionId: "session-a",
      timestamp: T0 + 3_000
    })
  );
  const takeover = reduceSessionEvent(
    state,
    makeEvent("assistant", 2, "agent.task.started", {
      turnId: "turn-b",
      sessionId: "session-b",
      timestamp: T0 + 4_000
    })
  );
  assert(takeover.accepted, "结束后允许新会话接管同一角色");
  state = takeover.state;
  equal(state.snapshot.employees.assistant.sessionId, "session-b");
  equal(state.snapshot.employees.assistant.turnId, "turn-b");
  equal(state.owners.assistant?.sessionId, "session-b");

  const lateFinish = reduceSessionEvent(
    state,
    makeEvent("assistant", 4, "agent.task.finished", {
      turnId: "turn-a",
      sessionId: "session-a",
      timestamp: T0 + 4_500
    })
  );
  assert(!lateFinish.accepted, "旧会话迟到 finished 不可覆盖新会话");
  equal(lateFinish.reason, "session-mismatch");
  same(lateFinish.state.snapshot, state.snapshot);

  const lateObserved = reduceSessionEvent(
    lateFinish.state,
    makeEvent("assistant", 5, "agent.activity.observed", {
      sessionId: "session-a",
      timestamp: T0 + 4_600
    })
  );
  assert(!lateObserved.accepted, "旧会话事件不可刷新新会话");
  equal(lateObserved.reason, "session-mismatch");
  same(lateObserved.state.snapshot, state.snapshot);
  equal(lateObserved.state.snapshot.employees.assistant.sessionId, "session-b");
  equal(lateObserved.state.snapshot.employees.assistant.sessionState, "working");

  const newFinish = reduceSessionEvent(
    lateObserved.state,
    makeEvent("assistant", 3, "agent.task.finished", {
      turnId: "turn-b",
      sessionId: "session-b",
      timestamp: T0 + 5_000
    })
  );
  assert(newFinish.accepted, "新会话当前轮次可正常结束");
  equal(newFinish.state.snapshot.employees.assistant.sessionState, "finished");
});

test("回放：同一事件序列与同一时间输入产生完全相同快照（纯 reducer）", () => {
  const events: SessionEvent[] = [
    makeEvent("assistant", 1, "agent.task.started", {
      turnId: "a-1",
      timestamp: T0 + 1_000
    }),
    makeEvent("researcher", 1, "agent.task.started", {
      turnId: "r-1",
      timestamp: T0 + 2_000
    }),
    makeEvent("assistant", 2, "agent.confirmation.requested", {
      turnId: "a-1",
      timestamp: T0 + 3_000
    }),
    makeEvent("assistant", 3, "agent.task.resumed", {
      turnId: "a-1",
      timestamp: T0 + 4_000
    }),
    makeEvent("researcher", 2, "agent.activity.observed", {
      timestamp: T0 + 4_500
    }),
    makeEvent("assistant", 4, "agent.task.finished", {
      turnId: "a-1",
      timestamp: T0 + 5_000
    }),
    makeEvent("reviewer", 1, "agent.task.started", {
      turnId: "v-1",
      timestamp: T0 + 6_000
    }),
    makeEvent("reviewer", 2, "agent.signal.lost", { timestamp: T0 + 6_500 }),
    makeEvent("reviewer", 3, "agent.task.resumed", {
      turnId: "v-1",
      timestamp: T0 + 7_000
    }),
    makeEvent("reviewer", 4, "agent.task.finished", {
      turnId: "v-1",
      timestamp: T0 + 8_000
    })
  ];

  const run = (): WorldState[] => {
    let state = fresh();
    const history: WorldState[] = [];
    for (const event of events) {
      const result = reduceSessionEvent(state, event);
      assert(result.accepted, `回放事件被拒绝: ${event.type} seq=${event.seq}`);
      state = result.state;
      history.push(state);
    }
    history.push(advanceWorldState(state, T0 + 60_000));
    return history;
  };

  const first = run();
  const second = run();
  equal(first.length, events.length + 1);
  for (let index = 0; index < first.length; index += 1) {
    deepEqual(first[index]?.snapshot, second[index]?.snapshot, `回放第 ${index} 步不一致`);
  }
  deepEqual(first[first.length - 1]?.snapshot, second[second.length - 1]?.snapshot);

  // Applying the same list to a fresh state must not write into its input.
  const inputState = fresh();
  const inputSnapshot = inputState.snapshot;
  const inputEmployee = inputSnapshot.employees.assistant;
  let replay = inputState;
  for (const event of events) replay = reduceSessionEvent(replay, event).state;
  deepEqual(inputState.snapshot, inputSnapshot, "reducer 不应修改输入快照");
  same(inputState.snapshot.employees.assistant, inputEmployee, "reducer 不应替换输入员工对象");
  equal(inputSnapshot.revision, 0);
  equal(inputSnapshot.employees.assistant.sessionState, "idle");
  assert(replay !== inputState, "回放必须产生新状态");
});
