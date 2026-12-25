# V0.0-A 开发与协作契约

[回到研究院](../README.md) · [产品与长期架构](architecture.md)

## 1. 本轮目标与边界

交付一个可在 macOS 独立启动的 Electron 桌面原型，以完整的 2.5D 等距像素办公室为第一视觉中心。至少呈现院长助理、研发员、审查员和一只猫，包含基础家具与环境装饰；支持展开/收起对话、点击员工切换对话上下文，以及模拟事件驱动员工视觉状态变化。窗口缩放后仍可用，TypeScript strict 类型检查和生产构建通过。

本轮只使用模拟员工、模拟事件和模拟对话。不接入真实大模型或 Agent SDK，不实现真实派工、代码执行、自动升级、长期记忆、SQLite、插件系统或多项目管理。事件和对话不是授权凭据，页面没有终端、斜杠命令、命令面板或通用执行接口。

长期产品规则仍以 [architecture.md](architecture.md) 为准：只有院长助理可以主动找院长；研发员和审查员只回复院长主动发起的对话。本轮的主动行为仅表现为助理的一条模拟欢迎语，员工状态和进度变化静默呈现在办公室中。

## 2. 技术基线

- Electron 45、TypeScript strict、React 19、PixiJS 8、Vite 8、electron-vite 6。
- pnpm 10；Node.js 使用 `^20.19.0 || >=22.12.0`，开发验证环境为 macOS。
- 主进程和预加载脚本构建为 CommonJS；渲染进程使用 ESM。
- 渲染进程启用上下文隔离与沙箱，关闭 Node.js 集成。
- 本轮模拟事件源在渲染进程内运行。未来真实事件源在 Electron 主进程接入，通过新增的窄 IPC 接口替换 `SessionEventSource`，像素场景接口不变。
- 不提前增加状态管理、路由、测试框架或桌面打包依赖。

## 3. 目录结构与文件所有权

`Owner` 是实际修改权限的边界。发现接口不足时先在本文件和公共类型中协商，不直接改他人模块内部实现。

```text
squid-office/
├── docs/
│   ├── architecture.md                 # 产品与长期架构（既有文档）
│   └── development-v0.0-a.md           # 技术负责人：本轮协作契约
├── src/
│   ├── main/
│   │   └── index.ts                    # 技术负责人：窗口、生命周期、固定 IPC
│   ├── preload/
│   │   └── index.ts                    # 技术负责人：最小 contextBridge
│   ├── shared/
│   │   ├── app.ts                      # 技术负责人：应用信息与 IPC 常量
│   │   ├── bridge.ts                   # 技术负责人：预加载桥接口
│   │   ├── conversation.ts             # 技术负责人：对话展示类型
│   │   ├── events.ts                   # 技术负责人：会话事件与事件源接口
│   │   ├── simulation.ts               # 技术负责人：世界存储/生命周期接口
│   │   ├── world.ts                    # 技术负责人：世界快照、坐标与资源标识
│   │   └── index.ts                    # 技术负责人：公共出口
│   └── renderer/
│       ├── index.html                  # 技术负责人：Vite 入口
│       └── src/
│           ├── main.tsx                # 技术负责人：React 启动入口
│           ├── App.tsx                 # 技术负责人：唯一总装位置
│           ├── contracts.ts            # 技术负责人：场景与 UI 组件 I/O
│           ├── env.d.ts                # 技术负责人：渲染进程桥类型
│           ├── components/
│           │   ├── OfficeStage.tsx     # 技术负责人：React 与 Pixi 接线
│           │   ├── officeStageRuntime.ts # 技术负责人：实例资源与统一尺寸同步
│           │   ├── __tests__/          # 技术负责人：生命周期与尺寸回归测试
│           │   ├── ConversationPanel.tsx   # MiniMax：对话区域
│           │   └── StatusBar.tsx           # MiniMax：顶部状态栏
│           ├── world/                  # DeepSeek：整个世界实现目录
│           │   ├── createDemoWorld.ts
│           │   ├── demoSessionSource.ts
│           │   ├── coordinates.ts
│           │   ├── reducer.ts
│           │   └── ...
│           ├── scene/                  # MiniMax：Pixi 场景和视觉资源
│           │   ├── createOfficeScene.ts
│           │   ├── sprites.ts
│           │   └── assets/             # PNG、精灵表和动画描述
│           └── styles/                 # MiniMax：全局与组件样式
├── electron.vite.config.mts             # 技术负责人
├── package.json                        # 技术负责人
├── tsconfig*.json                      # 技术负责人
└── pnpm-lock.yaml                      # 技术负责人：依赖变化时一起更新
```

所有权细则：

- **技术负责人（Kimi）**：根工程配置、`src/main`、`src/preload`、`src/shared`、React/Pixi 启动与生命周期、`App.tsx`、公共组件 props、最终集成与验收。
- **DeepSeek Harness**：`src/renderer/src/world/**`。实现地图和角色初始数据、坐标转换、模拟事件源、事件去重与乱序处理、员工状态、猫的七态状态机、世界快照与订阅。不要修改 Pixi 场景或 React 对话组件。
- **MiniMax**：`src/renderer/src/scene/**`、`src/renderer/src/styles/**`、`ConversationPanel.tsx`、`StatusBar.tsx`。实现像素资源、办公室、人物/猫动画和对话视觉。不要修改世界 reducer、主进程或预加载脚本。
- `App.tsx` 只由技术负责人修改。两位开发者分别提供约定入口，技术负责人在双方交付后替换骨架入口并完成接线。

## 4. 公共 TypeScript 类型

公共类型以 `src/shared/*.ts` 和 `src/renderer/src/contracts.ts` 的实际代码为准。跨模块传递快照和事件，不传可变类实例。

### 4.1 员工、地图与世界

- `EMPLOYEE_IDS` 固定为 `assistant`、`researcher`、`reviewer`；`WorldSnapshot.employees` 必须同时包含三人，不能增删对象来模拟选中状态。
- `EmployeeSnapshot.sessionState` 表达事实：`idle | working | waiting-confirmation | finished | unknown`。
- `EmployeeSnapshot.activity` 表达当前画面动作：`idle | walking | working | waiting | resting | unknown`。事实状态先更新，寻路和动画不能阻塞对话或状态展示。
- `EmployeeSnapshot.position` 是用于插值的连续等距坐标，`tile` 是逻辑所在整数格；`target` 为空表示没有移动目标。旧目标的到达回调必须由 DeepSeek 失效化。
- `CatSnapshot.state` 使用 `sleeping | wandering | eating | watching-agents | sitting-on-keyboard | knocking-things-over | ignoring-everyone` 七态。猫不能改变会话事件或对话权限。
- `WorldSnapshot.revision` 每次原子变更递增；`updatedAt` 使用 Unix 毫秒。`map` 描述格子尺寸和家具摆放，`furniture[].assetKey` 与视觉资源清单一一对应。

### 4.2 会话事件

`SessionEvent` 沿用长期架构的六类事件：

- `agent.task.started`、`agent.confirmation.requested`、`agent.task.resumed`、`agent.task.finished` 带 `turnId`。
- `agent.activity.observed`、`agent.signal.lost` 只更新会话级信息，不带 `turnId`。
- `(source, agentId, sessionId)` 确定员工身份，`seq` 在一次运行内递增，`timestamp` 为 Unix 毫秒。
- DeepSeek 的 reducer 必须忽略重复/倒退序号，以及不属于当前 `turnId` 的迟到结束事件。无法识别身份的演示事件不得创建额外小人。
- 事件不含聊天正文、代码、命令、文件路径、凭据或批准信息。

### 4.3 对话展示

`ConversationMessage` 和 `ConversationThread` 只用于本地模拟对话。`sender` 为 `director` 或固定员工 ID；消息没有 `approved`、`command` 等字段。MiniMax 可在面板内部维护按员工分开的模拟消息记录，切走再返回时保留记录。

### 4.4 预加载桥

V0.0-A 只暴露 `window.squidOffice.getAppInfo(): Promise<AppInfo>`。禁止暴露 `ipcRenderer`、通用 `send/invoke`、文件读写、Shell、动态模块加载或任意命令执行能力。真实事件源接入时单独审查新增接口。

## 5. 模块输入输出约定

### 5.1 DeepSeek：世界模块

入口文件：`src/renderer/src/world/createDemoWorld.ts`。

```ts
export function createDemoWorld(options?: DemoWorldOptions): WorldSimulation
```

`WorldSimulation`：

```ts
interface WorldSimulation {
  getSnapshot(): WorldSnapshot
  subscribe(listener: () => void): () => void
  start(): void
  stop(): void
}
```

- `start()` 启动模拟事件和猫的时钟，`stop()` 清理所有定时器、订阅和回调；两者都必须幂等。
- `getSnapshot()` 在状态未变化时返回同一个对象，供 React `useSyncExternalStore` 使用；每次更新发布不可变的新快照。
- `subscribe()` 返回退订函数。发布时先完成新快照，再通知订阅者；同一次事件涉及的多处变化只发布一次。
- `createDemoWorld({ seed })` 支持固定随机种子。猫的随机决策只在动作完成或计时器到期时发生，不随帧率发生。
- `demoSessionSource.ts` 实现 `SessionEventSource.start(emit)`，返回清理函数。事件源只发送 `SessionEvent`，不直接操作 React 或 Pixi。
- `coordinates.ts` 提供纯函数 `gridToScreen(point, origin?)` 和 `screenToGrid(point, origin?)`，常量取公共 `ISO_*`，不得另写一套比例。
- 世界模块不导入 `pixi.js`、`electron`、React 组件或 DOM API；可为了 `useSyncExternalStore` 适配单独创建一个 React hook，但核心 reducer 保持纯 TypeScript。

### 5.2 MiniMax：像素场景

入口文件：`src/renderer/src/scene/createOfficeScene.ts`。

```ts
export const createOfficeScene: OfficeSceneFactory
```

`OfficeStage` 已创建并初始化 Pixi `Application`，向工厂传入根 `stage` 和 `onSelectEmployee`。工厂可同步或异步返回 `OfficeScene`：

```ts
interface OfficeScene {
  update(snapshot: WorldSnapshot): void
  setSelectedEmployee(employeeId: EmployeeId | null): void
  resize(viewport: ViewportSize): void
  tick(deltaMs: number): void
  destroy(): void
}
```

- `update` 将世界快照映射到角色、家具、猫和状态视觉，不反向修改快照。
- `setSelectedEmployee` 只处理选中高亮；点击员工通过工厂回调返回固定员工 ID。
- `resize` 接收 CSS 像素尺寸。相机缩放、居中和小窗口布局由场景处理；保持像素清晰，不拉伸对话框。
- `tick` 的参数是实际经过的毫秒数，用于动画和插值，不改变会话事实或猫的逻辑状态。
- `destroy` 必须幂等，移除 ticker 回调、事件监听和本场景创建的资源。
- 不自行创建第二个 Pixi `Application`，不直接导入 `electron` 或 Agent SDK。

### 5.3 MiniMax：React 对话与状态栏

```ts
interface ConversationPanelProps {
  world: WorldSnapshot
  activeEmployeeId: EmployeeId
  collapsed: boolean
  onCollapsedChange(collapsed: boolean): void
  onSelectEmployee(employeeId: EmployeeId): void
}

interface StatusBarProps {
  instituteName: string
  now: Date
  workingCount: number
  mode: "demo"
}
```

- 点击办公室员工后，`App` 设置 `activeEmployeeId` 并展开面板；点击员工列表中的其他员工只切换上下文。
- 助理展示模拟欢迎语；研发员和审查员在被选中时不主动问候。发送后仅当前线程出现模拟回复，不自动打开面板、播放声音或切换到主对话。
- 面板提供展开/收起控件和自然语言输入框，不提供任何命令、派工、审批或升级按钮。
- 中文正文优先保证阅读宽度、行高、对比度和长时间阅读舒适度；办公室始终是主视觉，不使用后台管理式卡片墙。

### 5.4 技术负责人：装配与桌面容器

- `OfficeStage` 负责 React 接线，每次 effect 创建独立的 `officeStageRuntime`。runtime 独占自己的 Application、Scene、canvas、ticker、ResizeObserver 和事件监听；清理只释放所属实例，`runtimeRef` 清空前校验实例身份，迟到的初始化或场景工厂结果必须立即销毁。
- Renderer 与 Scene 使用同一个容器测量入口同步 CSS 逻辑尺寸，不启用 Pixi `resizeTo`。`ResizeObserver` 负责容器变化，窗口 resize 负责窗口变化，`matchMedia` 与 tick 中的只读检查共同负责连续 DPI 变化（事件缺失时也能收敛）；Renderer 按 `min(devicePixelRatio, 2)` 设置物理像素分辨率，Scene 始终接收 CSS 像素。Scene 的 resize 缓存键同时包含 CSS 宽高与封顶后的有效分辨率，DPR 变化时只重算相机、仍传 CSS 像素。相同尺寸和有效分辨率不重复 resize，容器为零或页面隐藏时停止 ticker，恢复后使用最新尺寸。
- `App` 使用 `useState` 持有唯一 `WorldSimulation`，以 `useSyncExternalStore` 同时供给 Pixi 和 React；挂载时 `start()`、卸载时 `stop()`。默认选中院长助理并展开对话，场景和面板共用同一个 `activeEmployeeId`。面板收起时不卸载组件，保留各员工的消息和草稿。
- 顶部 `workingCount` 统计 `sessionState === "working"` 的员工，包含正在走向工位的活跃任务；等待确认、已结束、信号未知和空闲不计入。顶部时钟使用真实系统本地时间。
- Electron 主进程只负责窗口、应用生命周期和固定 IPC；本轮不接触世界模拟数据。
- 世界停止、场景销毁和 React 卸载必须对应，不能遗留重复时钟或事件监听。

## 6. 坐标系与资源规格

### 6.1 逻辑坐标

- 地图原点 `(0, 0)` 是办公室后侧顶角的地砖中心；`+x` 朝屏幕右下，`+y` 朝屏幕左下，`+z` 垂直向上。
- 地砖实际像素尺寸 `64 × 32`，每单位高度为 `32px`。基础常量为 `ISO_TILE_WIDTH = 64`、`ISO_TILE_HEIGHT = 32`、`ISO_ELEVATION = 32`。
- 设 `origin = { x, y }` 为 `(0,0,0)` 地面接触点的屏幕坐标，则：

```text
screenX = origin.x + (x - y) × 32
screenY = origin.y + (x + y) × 16 - z × 32
```

- `gridToScreen` 返回地面接触点，不是图片左上角。角色与家具的锚点均为图片底部中心 `(0.5, 1)`；地面图案按地砖中心定位。
- 遮挡先按 `(tile.x + tile.y)` 排序，同一格再按 `z` 和稳定的实体 ID 排序。不得依赖数组偶然顺序。
- 员工走路的位置可为小数，逻辑格和寻路格必须是整数。反向屏幕取格使用同一原点并进行取整，边界由 DeepSeek 的地图逻辑校验。

### 6.2 像素资源

| 资源 | 规格 | 约定 |
| --- | --- | --- |
| 地砖 | 单张 `64 × 32px` PNG | 菱形完整落框，透明背景 |
| 员工 | 单帧建议 `32 × 48px` | 底部中心为脚的位置；朝向使用 `ne/nw/se/sw` |
| 猫 | 单帧建议 `32 × 24px` | 底部中心为地面接触点 |
| 家具 | 宽高使用 16px 倍数 | 底部中心对齐占地footprint中心，不改变逻辑格尺寸 |
| 精灵表 | 横向等宽帧，JSON 描述帧名与间隔 | 不把帧率绑定到显示器刷新率 |
| 图标 | `16 × 16px` 或 `24 × 24px` | 与对话图标风格一致 |

- 使用透明 PNG、sRGB、最近邻采样；不在高 DPI 下对像素资源做双线性缩放。优先整数倍缩放，小窗口需要非整数适配时仍以清晰、不变形为先。
- 资源通过 `src/renderer/src/scene/assets/` 内相对 URL 导入，让 Vite 处理构建路径；禁止写死开发服务器地址。
- `assetKey` 使用稳定的小写短横线字符串，例如 `desk-researcher`、`cat-default`、`plant-leafy`。资源缺失时保留可识别的占位并报告错误，不能阻塞对话。
- 动画建议：待机 4–6 fps、走路 8 fps、打字 6–8 fps；节奏以视觉资源为准，但状态转换必须由世界快照驱动。

## 7. 运行与验证

```bash
pnpm install       # 安装锁定依赖
pnpm dev           # Vite 开发服务器 + Electron 桌面窗口
pnpm typecheck     # strict 类型检查，分别覆盖 Node 与渲染进程
pnpm build         # 类型检查 + 主进程/预加载/渲染进程生产构建
pnpm preview       # 从 out/ 启动已构建应用

# 世界逻辑回归测试
node src/renderer/src/world/__tests__/run-tests.mjs

# OfficeStage 生命周期、容器尺寸与 DPI 回归测试
node src/renderer/src/components/__tests__/run-tests.mjs
```

正式入口为 `src/renderer/src/main.tsx` → `App.tsx`，直接装配真实世界、像素场景和对话组件，不依赖视觉夹具、URL 参数或固定时间。按以下清单验收：

1. 首屏完整呈现等距像素办公室、三名员工、一只猫和基础家具装饰。
2. 展开/收起对话；点击任意员工后打开对应上下文；不同员工的模拟消息互不串线。
3. 模拟开始、等待确认、恢复、结束、失去信号事件产生正确视觉状态；途中结束不会被旧到达回调覆盖。
4. 猫能自主切换状态，不改变员工会话和对话权限。
5. 调整窗口至最小尺寸及恢复，办公室、状态栏、对话均不重叠或溢出。
6. 重开窗口和 React 开发热更新不产生重复世界时钟、Pixi canvas 或 IPC 监听。
7. `pnpm typecheck` 和 `pnpm build` 通过；使用 `pnpm preview` 再验证生产资源路径和桌面启动。

## 8. 模块集成顺序

1. **技术负责人交付本契约与骨架**：依赖、strict 配置、公共类型、桌面生命周期、React/Pixi 空场景可运行。
2. **DeepSeek 与 MiniMax 并行实现**：DeepSeek 只依赖世界类型；MiniMax 可用自建视觉开发夹具演示场景，但不要把夹具写入公共世界模块。
3. **先接世界快照**：技术负责人接入 `createDemoWorld`，确认事件去重、员工/猫状态及订阅清理。
4. **再接像素场景**：以 `createOfficeScene` 替换空场景，完成资源加载、选中、排序、动画与缩放。
5. **最后接对话和整体样式**：接入 `ConversationPanel`、`StatusBar`，统一选中与展开状态，移除骨架临时入口和样式。
6. **最终验收**：开发模式与生产构建各走一遍完整清单，检查进程退出和资源释放；只集成约定范围，不顺手扩展产品能力。
