# squid-office 世界模块（DeepSeek · V0.0-A）

本目录是像素世界的纯 TypeScript 实现。它只依赖 `src/shared/*` 的公共类型与常量，
不导入 React、PixiJS、Electron、Agent SDK 或 DOM 渲染 API（host 计时器通过 `scheduler.ts`
抽象，可替换为手动时钟），也不包含全局可变状态。
所有新增文件都位于 `src/renderer/src/world/**`，没有修改公共接口、`App.tsx`、场景或样式。

入口与公共契约保持一致：

```ts
import { createDemoWorld } from "./createDemoWorld";
import type { DemoWorldOptions, WorldSimulation } from "../../../shared/simulation";

export function createDemoWorld(options?: DemoWorldOptions): WorldSimulation;
```

`createDemoWorld()` **不会自动 start**；调用方在挂载后调用 `start()`，卸载时 `stop()`。
`getSnapshot()` 可直接交给 `useSyncExternalStore`，`subscribe()` 返回退订函数。

## 文件地图

| 文件 | 内容 |
| --- | --- |
| `coordinates.ts` | `gridToScreen` / `screenToGrid` / `screenToGridContinuous`、方向、遮挡排序 |
| `layout.ts` | 16×12 办公室地图、家具、房间、三工位、休息点、猫目标点、资产 key |
| `occupancy.ts` | 家具 footprint、占用查询、座椅归属、家具锚点 / 遮挡深度 |
| `motion.ts` | 4 邻格 BFS、员工/猫步行规划、时间参数化的行走插值 |
| `state.ts` | 内部 `WorldState`、初始员工、快照相等判断与 revision 构造 |
| `reducer.ts` | 纯 `reduceSessionEvent`：去重/乱序、会话绑定、轮次与动作规则 |
| `replay.ts` | `applySessionEventAt` / `replaySessionEvents`：事件时刻推进与可复现回放 |
| `advance.ts` | `advanceWorldState(state, now)`：行走推进 + 猫时钟，一次 tick 一次 revision |
| `cat.ts` | 猫七态状态机、驱动、独立随机流、按到期时刻精确推进 |
| `demoSessionSource.ts` | 可替换的 `SessionEventSource` 演示实现 |
| `simulation.ts` | `createWorldSimulation`：时钟、事件源、订阅与世界生命周期 |
| `createDemoWorld.ts` | 契约入口（演示事件源 + 默认种子 130） |
| `random.ts` / `scheduler.ts` | 可序列化的 Mulberry32 随机游标；系统/手动调度器 |
| `index.ts` | 世界模块的统一便捷出口；公共契约入口仍是 `createDemoWorld.ts` |
| `__tests__/` | 零依赖测试、测试运行器与可注入的测试工具 |

## 用法示例

### 1. 最小接线

```ts
import { createDemoWorld } from "./world/createDemoWorld";

const world = createDemoWorld({ seed: 130 });

const snapshot = world.getSnapshot(); // 初始快照：revision 0，三人 idle，猫 sleeping
const unsubscribe = world.subscribe(() => {
  render(world.getSnapshot()); // 先有新快照，再通知；无变化时对象引用不变
});

world.start();  // 幂等；启动世界 tick 与演示事件源
// ...
unsubscribe();
world.stop();   // 幂等；清理 tick 与事件源全部定时器/回调
```

在 `App` 中可直接把两个无 `this` 依赖的方法交给 React：

```ts
const snapshot = useSyncExternalStore(world.subscribe, world.getSnapshot);
useEffect(() => {
  world.start();
  return () => world.stop();
}, [world]);
```

### 2. 坐标、占用与遮挡（场景可只读使用）

```ts
import { gridToScreen, screenToGrid, compareOcclusion } from "./world/coordinates";
import { OFFICE_MAP, OFFICE_OCCUPANCY, WORKSTATIONS } from "./world/layout";
import { getFurnitureOcclusionEntry, getFurnitureAnchor } from "./world/occupancy";

const origin = { x: 400, y: 120 };
const anchor = gridToScreen({ x: 5, y: 3, z: 0 }, origin); // 地面接触点
const tile = screenToGrid(anchor, origin);                  // { x: 5, y: 3 }（最近整数格）

const seatIsOccupied = OFFICE_OCCUPANCY.seatByTile["5,3"];   // "assistant"
const desk = WORKSTATIONS.assistant.deskId;
const footprintAnchor = getFurnitureAnchor(OFFICE_OCCUPANCY.furnitureById[desk]!);
// footprintAnchor 是连续格坐标（可能是 .5）；再调用 gridToScreen 得到图片底部中心锚点

const assistant = snapshot.employees.assistant;
const entries = [
  ...OFFICE_MAP.furniture.map(getFurnitureOcclusionEntry),
  { id: "assistant", x: assistant.tile.x, y: assistant.tile.y, z: assistant.position.z }
];
entries.sort(compareOcclusion); // x+y → z → id
```

### 3. 可控时间 / 确定性回放（测试与调试）

```ts
import { createManualScheduler } from "./world/scheduler";
import { createWorldSimulation } from "./world/simulation";

const scheduler = createManualScheduler(1_000_000); // 模拟时间起点
const world = createWorldSimulation({ seed: 130, scheduler, catEnabled: true });
world.start();
scheduler.advance(5_000);      // 一次性推进 5 秒：tick、事件、猫都按到期时刻精确处理
const snapshot = world.getSnapshot();
world.stop();
```

`createWorldSimulation` 的额外选项只属于世界模块内部，不改变共享的 `WorldSimulation`
接口：`scheduler`、`eventSource`、`catEnabled`、`tickIntervalMs`。默认 tick 为 50ms，
演示世界默认使用系统时间与 `Date.now`；固定 `seed` + 手动调度器时完全可复现。

### 4. 替换事件源（未来真实 Agent）

```ts
import type { SessionEventSource } from "../../../shared/events";
import { createWorldSimulation } from "./world/simulation";

const source: SessionEventSource = {
  source: "codex",
  start(emit) {
    const unsubscribe = connectUpstream(emit); // 只发送 SessionEvent
    return () => unsubscribe();
  }
};
const world = createWorldSimulation({ eventSource: source, scheduler });
```

事件源不需要知道世界、Pixi 或 React；渲染层也无需知道事件来自 demo 还是 codex。
`demoSessionSource.ts` 只调用 `emit(event)` 并返回清理函数。

### 5. 事件回放：先推进到事件时刻，再应用事件

`reduceSessionEvent` 是纯事件转换，**不会自行推进行走或猫的时钟**。连续调用 reducer
后才在末尾推进一次，会漏掉 `confirmation.requested` / `finished` / `signal.lost`
之前已经发生的移动（评审 D-04）。回放请用统一的 `replaySessionEvents`，或在每个事件前
使用 `applySessionEventAt`：

```ts
import { createInitialWorldState } from "./world/state";
import { replaySessionEvents } from "./world/replay";
import { WORLD_TICK_MS } from "./world/simulation";

const initial = createInitialWorldState({ now: 0, seed: 130, catEnabled: false });
const result = replaySessionEvents(initial, recordedEvents, {
  until: 2_000,
  tickIntervalMs: WORLD_TICK_MS // 可选：复刻正常模拟的 tick 节奏
});
const finalSnapshot = result.snapshot;
```

逐步版本：

```ts
import { applySessionEventAt } from "./world/replay";

let state = initial;
for (const event of recordedEvents) {
  state = applySessionEventAt(state, event).state; // 先推进到 event.timestamp，再 reduce
}
```

时间语义（与 `WorldSimulation` 的事件处理一致）：

- **应用时刻**：`at` 默认取 `event.timestamp`；世界先推进到
  `max(state.now, at)`，再在该时刻应用事件。`at < state.now` 的迟到事件在当前时刻
  应用，世界时间绝不倒退；`lastActivityAt` 也只取最大值。
- **同一时间戳**：不会重复推进时间；事件严格按输入数组顺序应用。`replaySessionEvents`
  的顺序就是数组顺序；乱序/重复 `seq` 仍由 reducer 的游标规则拒绝。
- **`until`**：可指定最终观察时刻；回放至少推进到它。
- **`tickIntervalMs`**：传入时回放按 `initialState.now + n * tickIntervalMs` 运行 tick；
  与事件同一时间戳的 tick 先执行（与实时模拟的注册顺序一致）。因此可以和正常手动
  调度模拟得到逐事件、逐字段（含 `revision`/`updatedAt`/猫）完全相同的快照——
  `__tests__/review.test.ts` 用 15 个事件验证了这一点；假设 `initialState.now` 是当时
  模拟的启动时刻。不传该选项时只推进到事件时刻，不产生中间 tick，`revision` 也不
  必然等于实时模拟。
- **原子 revision**：`applySessionEventAt` 把“推进到事件时刻”和“应用事件”合并为一次
  `revision + 1` 的原子发布（实时模拟中对应一次通知）；不会因为事件前有运动追赶而
  让订阅者看到两次版本跳变。
- `reduceSessionEvent` 本身仍是纯函数，保持不变；直接调用它时，调用方必须自己先
  `advanceWorldState(state, eventTime)` 到事件时刻，不能用旧示例里“最后统一推进一次”
  的写法。每次被接受的事件在可见字段变化时只产生一个新 `WorldSnapshot`
  （`revision + 1`、`updatedAt` = 应用时刻）；相同输入得到相同输出。

## 坐标系约定

- 逻辑原点 `(0,0,0)` 是办公室后侧顶角地砖的中心；`+x → 屏幕右下`、`+y → 屏幕左下`、
  `+z 垂直向上`。默认屏幕原点为 `{ x: 0, y: 0 }`，可给两个函数传同一个 `origin`。
- 常量全部来自公共 `ISO_*`：`screenX = origin.x + (x-y)*32`，
  `screenY = origin.y + (x+y)*16 - z*32`。没有另写比例。
- `gridToScreen(point, origin?)` 接受 `GridPoint` 或带 `z` 的 `IsoPoint`，返回地砖中心
  / 地面接触点（不是图片左上角）。`screenToGrid` 只在地面平面 `z=0` 上取最近整数格；
  屏幕逆投影无法恢复高度，需要精确小数时用 `screenToGridContinuous`。
- `EmployeeSnapshot.position` / `CatSnapshot.position` 是**连续格/等距空间坐标**
  （分数 `x/y`、`z` 为高度单位），不是屏幕像素；场景需用 `gridToScreen(position, origin)`
  转成屏幕锚点。`tile`、`target` 是整数逻辑格。
- 朝向 `ne | nw | se | sw` 由移动向量决定：`+x → se`、`+y → sw`、`-x → nw`、`-y → ne`。
- 遮挡排序 `compareOcclusion(a,b)`：先比较 `a.x + a.y`（屏幕纵深），再比较 `z`，
  最后按实体 `id` 的字典序；`sortByOcclusion` 返回新数组。家具使用
  `getFurnitureOcclusionEntry`（footprint 最前格）；员工可用 `tile` + `position.z` 构造。
  排序结果不依赖输入数组顺序。

## 地图、占用与工位

`OFFICE_MAP` 为 `id = "squid-office-main"`、`16 × 12`、`floorAssetKey = "floor-wood"` 的单房间。
`OFFICE_ROOM`（名称、边界）与 `WORKSTATIONS` 是静态布局数据；`OFFICE_LAYOUT` 把 room、map、
workstations、休息点/初始点与猫的布局聚合成一个只读对象。

| 员工 | 工位 seat（椅子） | keyboard（猫可趴） | watch（猫监工位） | 初始/休息点 |
| --- | --- | --- | --- | --- |
| assistant | (5,3) | (5,2) | (6,3) | (2,9) |
| researcher | (10,3) | (10,2) | (10,4) | (3,9) |
| reviewer | (10,7) | (10,6) | (10,8) | (4,9) |

展示名固定为 **院长助理 / 研发员 / 审查员**；内部 title 分别为 研究协调、实现与验证、独立复查。

- footprint 以 `position` 为首格（沿 `+x` 宽、沿 `+y` 深），旋转目前仅是视觉属性，不改变逻辑
  footprint；`rug`/`window`/`door` 不阻挡，其余家具阻挡；员工可进入**自己的椅子**。
- 占用查询：`createOccupancy(map, { seatByFurnitureId })`、`getTileOccupancy`、
  `isOpenTile`、`isEmployeePassable`、`OFFICE_OCCUPANCY`。`createOccupancy` 拒绝重复家具 ID。
- 寻路：确定性 4 邻格 BFS（固定邻格顺序），返回不含起点、含终点的路径；越界、墙/家具
  阻挡、别人椅子均返回 `null`。`planEmployeeWalk` / `planCatWalk` 处理起点在格子中间
  （等待/结束中断后）时的首段半格；猫允许经过椅子并把沙发、猫床、猫碗、键盘当作目标。
- 家具底部中心锚点 `getFurnitureAnchor` 与 footprint 查询 `getFootprintTiles`。

地图家具资产 key（稳定小写短横线）：`floor-wood`、`desk-assistant`、`desk-researcher`、
`desk-reviewer`、`chair-office`、`sofa`、`bookshelf`、`plant-leafy`、`rug`、`window`、
`door`、`lamp`、`cat-bed`、`cat-bowl`、`wall-clock`、`mug`、`book-stack`。
场景只需按 key 映射精灵；缺失时由场景保留占位，不影响世界逻辑。

## 世界状态与快照

公共 `WorldSnapshot` 始终包含固定三名员工（不增删对象、不用空值表示选中）：
`map`、`employees`、`cat`、`revision`、`updatedAt`。`updatedAt` 是**最近一次可见快照变化的
模拟时刻**（Unix ms），不是连续时钟；内部 `WorldState.now` 保存当前推进到的模拟时间。
内部状态另外保存：每个会话的 `seq` 水位、当前会话归属、尚未完成的 `EmployeeMotion`、
每个员工的 `turnLifecycles`（轮次 `phase` + 有界的已结束/已替换轮次 key 历史）、
猫的 deadline/驱动/冷却/随机游标。内部状态也不可变（reducer 返回新对象）。

- 初始：三员工 `idle/idle`，`sessionId/turnId/lastActivityAt = null`，位置为各自休息点，
  朝向 `se`；猫 `sleeping` 在沙发 (2,8)；`revision = 0`，`updatedAt = 初始时刻`。
- 只读快照：同一状态重复 `getSnapshot()` 返回同一对象；任何可见变化发布新的不可变对象，
  旧对象不被修改。一次事件/一次 tick 的所有变化只递增一次 `revision`、只通知一次。
- **房间、工位、当前选中员工**：共享 `WorldSnapshot` 没有这些字段（不自主扩展）。房间与
  工位在 `layout.ts` 的静态布局中；选中员工属于 `App` 的 UI 状态。内部模拟时间通过
  调度器和 `updatedAt` 可观测。

## 会话事件处理

### 事件 → 员工状态

| 事件 | sessionState | activity | 行动 |
| --- | --- | --- | --- |
| `agent.task.started` | `working` | 行走中 `walking`，到达后 `working` | 从当前位置寻路去本人工位，坐下朝向工位 |
| `agent.confirmation.requested` | `waiting-confirmation` | `waiting` | 取消当前行走并停在原地、`target = null` |
| `agent.task.resumed` | `working` | `walking` → `working` | 从停下时的连续位置继续去工位；仅 active 轮次，已结束（含失信号）拒绝 |
| `agent.task.finished` | `finished` | 去休息区 `walking`，到达后 `resting` | 无论 `passed/failed/unknown`，事实都是本轮结束；结果不是公开字段 |
| `agent.activity.observed` | 保持不变 | 保持不变 | 只把 `lastActivityAt` 更新为较大的时间戳，**不会**清除等待确认 |
| `agent.signal.lost` | `unknown` | `unknown` | 只改变连接显示：停止行走、`target = null`，保留已知 `turnId` 与 `lastActivityAt`，**不改变内部任务终态** |

- 事实状态先变，动画/寻路不阻塞状态展示；`WalkPlan` 无路可走时仍直接显示 `working`/`resting`（本图所有目标可达）。
- 每次更换目标都会**替换**旧 `EmployeeMotion`（时间参数化、没有延迟到达回调）。等待确认、
  结束、失信号、新轮次都会清除/替换旧行动，因此“到工位途中结束”后不会在旧到达时刻坐回椅子。
  已覆盖：结束、等待、恢复、失信号、轮次覆盖。
- 没有单独公共 `blocked` 枚举：本轮以 `waiting-confirmation`（等待确认）映射“被阻塞、等待决定”；
  `finished.failed` 显示为 `finished`。结束工作的事实来自 `finished`；`signal.lost` 只表示
  连接未知，不是“任务结束”。`进入休息` = 结束后的 `walking → resting`。长期架构中阻塞原因、
  结果详情属于任务运行时，不是像素事件。

### 去重、轮次与会话归属（`reduceSessionEvent`）

- 身份游标：`(source, agentId, sessionId)`；`seq` 等于已见最高值 → `duplicate-sequence`，
  更小 → `stale-sequence`，均忽略且不产生新状态。更大的 `seq` 会先记入水位——之后若因
  会话/轮次规则被拒绝，其重复投递仍是重复事件。`invalid-event` 与 `unknown-employee`
  不消耗水位，便于上游修正后重发。
- **内部轮次阶段**（`WorldState.turnLifecycles[employeeId]`，公共快照没有此字段）：
  - `none` 尚未开始；`active` 正在工作/等待确认（可能已失信号）；`ended` 当前轮已 finished。
  - `signal.lost` 只把公共 `sessionState`/`activity` 设为 `unknown`，**不改变内部 phase**。
    因此 finished → signal.lost 之后仍是 `ended`：resumed、confirmation、再次 finished 都被
    `invalid-transition` 拒绝（D-01，任务不会复活）；active → signal.lost 之后仍可 resumed。
  - `finished` 只接受 phase `active` 的当前轮（working / waiting-confirmation / unknown 均可），
    接受后 phase 变成 `ended`。
- **`turnId` 校验**：
  - `confirmation.requested` / `task.resumed` / `task.finished` 必须匹配当前 `turnId`
    （否则 `turn-mismatch`）且 phase 为 `active`（否则 `invalid-transition`）；已结束轮次不能
    再 confirmation / resumed / finished。旧轮次迟到的结束/确认/恢复即使有新 `seq` 也不生效。
  - `task.started` 是唯一可以开启新轮次的事件：
    * 与当前会话、当前 `turnId` 相同且 phase `active` → **幂等接受**：只推进 seq 水位，不改
      可见快照、不重置运动/目标；失信号后的重复 started 也不会把 unknown 改回 working。
    * 当前轮相同但 phase `ended` → `invalid-transition`。
    * `(source, agentId, sessionId, turnId)` 在已结束/被替换历史中 → `turn-mismatch`，
      不论 seq 是否更大、timestamp 是否更晚、turnId 字符串大小如何。
    * 未见过的轮次：当前会话可以开启并覆盖当前轮（旧当前轮被 retire）；其他 session 还必须
      满足内部 phase 不是 `active`（`none` / `ended`）。`ended` + signal.lost 的公共 unknown
      仍允许新 session 接管（D-01）。
  - 历史 key = `turnIdentityKey(source, agentId, sessionId, turnId)`；每员工最多保留
    `MAX_RETIRED_TURN_KEYS_PER_EMPLOYEE = 64` 条，最旧淘汰。防止无界增长；代价是更老的
    turnId 被淘汰后再次出现时无法识别（协议没有单调轮次序号/epoch），见已知限制。
  - 先后不使用 turnId 字典序或 timestamp 排序；由 seq 接收顺序、当前轮与历史集合决定。
- 身份解析：本轮演示事件使用固定员工 ID 作为 `agentId`（`assistant|researcher|reviewer`）。
  未知 `agentId` 直接被忽略，绝不创建新员工。未来真实 Agent 的映射（如 `codex-001 → assistant`）
  需要技术负责人扩展公共接口/映射，不在本轮擅自增加。
- 会话归属：首个被接受的员工事件认领其 `(source, agentId, sessionId)`。内部 phase 为 `active`
  时，其他 session 的事件被 `session-mismatch` 拒绝；phase 为 `none` / `ended`（包括 ended 后
  signal.lost 的公共 unknown）时，其他 session 可通过未见新轮次的 `task.started` 接管同一角色。
  旧 session 的迟到事件（非 started，或 started 指向旧 turn）仍被拒绝。
- 事件校验：`source/agentId/sessionId/seq/timestamp/turnId/result` 类型与取值范围在运行时检查；
  无法识别的类型按 `invalid-event` 忽略。reducer 的返回值 `{state, accepted, reason}` 便于诊断。

## 模拟时钟、生命周期与确定性

- `simulation.ts` 持有唯一的 `WorldSimulation` 闭包状态：`state`、监听者 Map、当前 run
  （run id / tick 取消函数 / 事件源 cleanup）。每次 `start()` 创建新的 run 身份；该 run 的
  emit 与 tick 闭包都捕获它，run 停止后永久失效（旧 emit / 旧 tick 回调即使被调度器或事件源
  再次调用也直接忽略，D-03）。**不会**在模块级存放可变状态，可同时创建多个世界。
- `start()`：幂等；无 active run 时新建 run、注册 tick 并调用 `eventSource.start(emit)`。
  `stop()`：幂等；先摘掉 active run，再取消本 run 的 tick、调用本 run 的 cleanup。事件源在
  `start` 内同步 emit、或订阅回调里同步执行 stop/start 时，稍后返回的 cleanup 仍只归属它
  所属的旧 run，新 run 的 tick/cleanup 不会被覆盖；`start` 抛错只回滚失败 run 的 tick，
  之后可以正常重试，失败 run 的 emit 在重试后同样失效。停止后不受理任何旧 run 的迟到
  事件，快照保持不变。**订阅与退订归调用方**：`stop()` 不注销 `subscribe()` 注册的外部
  监听器（否则 `useSyncExternalStore` 在 stop/start 后会失去更新），调用方/React 负责调用
  返回的退订函数。世界内部无订阅残留。
- `tick` 每 50ms 推进员工行走与猫；无可见变化时复用同一个 `snapshot` 对象且**不通知**。
  一次 tick 中多个实体变化合并成一个新快照、一次 revision。`getSnapshot()` 永远最新。
- 模拟时间默认 `Date.now()`（通过 `systemScheduler`）。测试注入 `createManualScheduler(t0)`：
  `advance(ms)` 按到期时间 + 注册顺序执行定时器，`pendingCount()` 可验证清理；
  `advance` 回拨/负时长会抛错。手动调度器是确定性的虚拟时钟，不读系统时间。
- 猫自己的 deadline 与到达时刻用**事件到期时刻**而不是 tick 采样时刻推进：同一 seed 下，
  17ms 与 97ms 步长的状态序列、最终快照、随机游标完全一致（有测试）。随机数仅在状态/计时器
  到期或目标失效时抽取，不随帧率抽取；猫与演示事件源使用独立随机流（`mixSeed` 分盐），
  所以“关闭猫再跑一次”员工快照序列逐 tick 完全一致。
- 事件处理/回放：模拟中的每个事件都经 `applySessionEventAt(state, event, scheduler.now())`，
  先把世界推进到事件时刻，再 reduce——不会丢失等待/结束/失联事件之前的移动（D-04）。
  `replaySessionEvents` 可离线复现同一过程；传入 `tickIntervalMs` 并按初始 now 对齐时，
  逐事件与最终快照（含 revision/updatedAt/猫）与正常模拟完全一致（15 事件一致性测试）。
  `reduceSessionEvent` / `advanceWorldState` 仍是纯函数；同 seed + 同手动调度起点逐 tick 可复现。

## 演示事件源（默认）

`createDemoSessionSource({ seed?, scheduler? })` 返回 `{ source: "demo", start(emit) }`，
只用 `emit` 发送事件，不接触世界或渲染。三名员工各有独立 script / RNG / seq / turn 计数器，
sessionId 固定为 `demo-session-{employeeId}`，turnId 为 `demo-{employeeId}-turn-{n}`，
`seq` 从 1 开始且每会话连续递增，时间戳取 `scheduler.now()`。

- 演示循环模板按员工轮换：assistant `[confirm, steady, failed, signal]`、
  researcher `[steady, failed, confirm, signal]`、reviewer `[signal, confirm, steady, failed]`。
  因此首轮就覆盖六类事件；`confirm` 模板会在等待确认期间插入 `activity.observed`
  以演示“观察到活动不清除等待”；`signal` 模板演示 `unknown → resumed → finished`。
- 首次启动错峰约 0.9–4.7s；每轮包含 3.5–10s 工作、2.5–4.5s 等待、5.5–9s 休息等随机时长。
  不依赖世界状态（纯时间线），所以替换事件源不影响世界 reducer。
- 同一 source 实例 `stop()` 后再次 `start()` 会保留 seq/turn/RNG 计数（不会用重启后的 seq 1
  被世界当成重复事件）；需要从头回放请创建新 source。`stop()` 取消所有待发定时器并对重复
  cleanup 保持幂等。

## 猫的七态

`CatSnapshot.state` 使用公共联合类型的七种值；`wandering` 同时表示飞行中的行走 / 决策阶段，
其余状态为带内部 deadline 的定时状态（到达后才进入目标状态，目标 `target` 在行走时非空）。

| 状态 | 进入 | 离开 |
| --- | --- | --- |
| `sleeping` | 初始在沙发；困意 ≥ 0.78 时走到猫床/沙发 | 睡 8–13s（初始 5–8s）后 `wandering`，困意清零 |
| `wandering` | 醒来、状态结束、目标失效后 | 选新目标；抵达后再决策 |
| `eating` | 饿意 ≥ 0.68 且到达猫碗 | 吃 3.5–5.5s，饿意降为 0.06 → `wandering` |
| `watching-agents` | 走到正在工作（`sessionState=working && activity=working`）的员工旁，观察 1.2–2.6s | 员工离开工作（tick 内立即）→ 重选；到期 68% 机会去键盘 |
| `sitting-on-keyboard` | 监工到期且仍在工作时，走到其键盘桌格 | 4–7s 后跳下 → `wandering` |
| `knocking-things-over` | 靠近冷却结束的摆件（mug/book-stack）落点 | 0.9–1.4s 后给该摆件 45s 冷却 → `wandering` |
| `ignoring-everyone` | 随机闲暇，或找不到任何目标 | 4–8s 后 → `wandering` |

- 决策顺序：先目标失效（员工离开、路径/目标不可达），再检查饿意 → 困意，再考虑监工（62% 概率），
  再考虑推摆件（32%），再随机选择“谁都不理”（28%）或巡视。普通随机只在到达/状态到期时抽一次。
- 独立资源：猫有独立 `rngState`、`hunger/sleepiness/driveAt`、`stateUntil`、`cooldowns`、
  目标 `walk`。`advanceCat(snapshot, runtime, now, employees)` 只读取员工快照并只返回猫快照/运行时；
  它没有返回员工改变的路径。猫趴键盘时员工仍可请求确认、继续等待；被测用例验证员工快照引用
  在猫多个 tick 后保持完全一致。
- 已知取舍：猫一旦决定去键盘，即使员工在走过去的途中离开也会先趴上去（“猫的独立状态”），
  在键盘状态中到点才离开；员工的等待/失信号无需解除猫的占用。监工目标在员工离开时立即失效。
- `advanceCat` 的入参不会被修改（纯转换）；快照有变化才返回新对象，否则复用入参快照。

## 测试

```bash
# 世界逻辑测试：自带极简 TS 用例，编译到系统临时目录后用 Node 执行，不安装任何依赖
node src/renderer/src/world/__tests__/run-tests.mjs

# 项目级 strict 类型检查（包含世界测试文件）
pnpm typecheck
```

当前结果（TypeScript 7.1.2 / Node 24.9.0）：

- 世界测试 **49 / 49 通过**：原有 36 项全部继续通过，新增 13 项架构评审回归；本机约 40ms
  虚拟推进（外加 tsc 编译时间）。
- 世界 + `src/shared` 的 strict 单独检查通过；整仓 `pnpm typecheck` 还覆盖其他负责人并行修改
  的 `scene/**` 等目录，交付时状态见整改报告（本模块文件无类型错误）。

测试分布：`coordinates.test.ts` 5 项（正逆投影、多原点回环、最近格/连续值、方向、遮挡）、
`map.test.ts` 5 项（资产/工位/边界/占用/寻路/锚点）、`reducer.test.ts` 10 项（初始、started、
等待/恢复、中途结束、重复序号、失信号、轮次覆盖、员工隔离、会话接管、纯回放）、
`cat.test.ts` 7 项（初始、步长无关、七态覆盖、猫/员工隔离、监工目标失效、键盘期等待、纯性）、
`simulation.test.ts` 9 项（订阅、生命周期、源清理、codex 源替换、原子 revision、确定性、
关闭猫对比、演示源 seq/六类事件、入口）、`review.test.ts` 13 项（D-01 2 项、D-02 4 项、
D-03 4 项、D-04 3 项）。重点覆盖题目要求的坐标回环、地图边界、状态更新、重复/倒退事件、
员工隔离、猫/员工隔离；另覆盖乱序旧轮次、中途结束、seed 固定、清理幂等，以及四类评审边界：
终态不可复活、旧轮次不可复辟、旧运行回调失效、逐事件时间正确的回放与实时模拟一致性。

测试运行器使用仓库已有的 `node_modules/.bin/tsc` 和 Node 内置模块，临时编译产物放在
`os.tmpdir()` 并在结束后删除；不添加测试框架或 `package.json` 脚本/依赖。

## 已知限制与契约说明

1. **公共接口是唯一事实来源**：`WorldSnapshot` 没有 `rooms`、`workstations`、`selectedEmployeeId`、
   `simTime` 字段；这些分别放在 `layout.ts` 静态布局、内部 `WorldState.now` 与 `App` 中，没有
   自主扩展公共类型。`updatedAt` 只在可见变化时更新，不适合当连续计时器。
2. **没有独立 blocked 状态/事件**：沿用六类 `SessionEvent`，等待确认即等待决定；`failed` 仍只
   表现为 `finished`（`result` 不进快照）。如未来产品需要独立“阻塞原因/结果”展示，需要技术
   负责人先在公共类型中约定，当前不提前加。
3. **身份解析只支持固定 demo 身份**：`agentId` 必须直接是三个 `EmployeeId` 之一。真实 Codex
   的任意 agentId → 角色的映射需要后续公共契约；未知身份永远不创建小人。一个员工同时只有
   一个活跃 session；内部轮次 phase 不是 `active`（`none`/`ended`，包括 ended 后 signal.lost
   的 unknown 显示）时，其他 session 的未见新轮次 `task.started` 才能接管。
4. **轮次历史是有限的（每员工 64 条）**：只有被接受过的 started/finished 轮次进入历史；
   最旧 key 会被淘汰。淘汰后，一个很早以前已结束的 turnId 若再次以 started 出现，公共协议
   无法区分“旧轮次复活”与“从未见过的新轮次”，可能被当成新轮次接受。当前已结束的当前轮
   同时由 `phase = ended` 和当前 `turnId` 保护，不受淘汰影响。要彻底消除该边界，建议公共协议
   增加单调的轮次序号/epoch（例如 `turnOrdinal`）或由适配器保证 turnId 永不复用并提供水位；
   本轮不擅自修改 `SessionEvent`。
5. **回放 tick 的锚点假设**：`replaySessionEvents` 传入 `tickIntervalMs` 时，把
   `initialState.now` 当作原模拟的启动时刻，并假设同一时间戳的 tick 先于事件（与
   `WorldSimulation` 的注册顺序一致）。如果原模拟是在创建世界很久之后才 `start()`，或使用了
   不同的 `tickIntervalMs`，需按当时的启动锚点/间隔调整输入；不传 tick 的回放只保证事件层面
   的状态一致，不保证 `revision` / `updatedAt` 与实时 tick 数一致。
6. **模拟时间在 stop 期间继续流逝**：`stop` 取消全部定时器并冻结快照，但重启后的首个 tick 会
   按调度器当前时间推进，猫/行走可能快速追赶到当前时刻（超过 512 次状态转换时留到下一 tick）。
   若未来需要真正的暂停/恢复，应增加暂停语义并重置 deadline，而不是在 UI 层假装暂停。
7. **`stop()` 不代注销外部 `subscribe()` 监听器**：由调用方（`useSyncExternalStore`）负责退订，
   以免 start/stop 后订阅关系丢失；`stop()` 清理的是世界内部全部定时器、source cleanup 与待发回调。
8. **猫的简化行为**：没有完整寻路/动画行为；键盘占用只是画面状态，不会阻止员工工作或确认；
   冷却只有内部记录，未进入公共快照；不实现召唤回应/完整“拒绝所有人”的权限语义。选目标只检查
   当前可达的预设点，不动态改地图。猫的 `walk` 允许穿椅子与目标家具格，不模拟跳跃/高度。
9. **地图是单房间、固定家具**：没有家具动态增删/搬动、旋转 footprint 变化、家具高度 z 排序；
   路径只做 4 邻格 BFS，没有动态障碍、路径平滑、会议/门禁。家具旋转字段当前恒为 0（视觉属性）。
10. **性能取舍**：tick 50ms（非每帧），行走位置由时间参数直接计算（不累积、无逐段回调）；无变化
   快照引用复用，未变化 tick 不通知。猫的内部运行时每个开启的 tick 会生成小对象，但快照对象
   在无可见变化时复用——对 V0.0-A 演示规模足够，未提前实现 ECS/对象池。
11. **未改动集成层**：`createDemoWorld` 已按契约可被 `App` 的 `useSyncExternalStore` 使用，但
   `App.tsx` / `OfficeStage` / 场景 / 样式归技术负责人和 MiniMax，本轮没有修改，因此本模块通过
   独立测试与世界 + shared 的 strict 检查验证，未替他们改接线或视觉资源。
