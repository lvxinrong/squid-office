# 知墨独立对话预览（KM-002）

## 范围与结构

独立实现位于 `src/renderer/src/conversation-preview/`，不修改正式 `App.tsx`、正式对话面板、场景、工作区、主进程、preload 或共享类型。

- `store.ts`：不可变快照与订阅，按实验室、员工、会话隔离正文、请求、草稿、阅读位置、未读、断线状态和引用目录。首份有效快照前保持未知代次并缓存事件，支持从 0 或已有非零代次建立视图。
- `chatPort.ts`：与共用约定一致的 `ChatPort` 接口及目标构造。
- `fakeChatPort.ts`：无网络离线替身，支持流式、取消、断线 partial、恢复后续写、reset 和监听器清理；读写、订阅、取消和重置均校验会话与实验室、员工的完整绑定。
- `markdown.ts` / `MarkdownContent.tsx`：自有受限 Markdown 解析和 React 渲染，不用 `dangerouslySetInnerHTML`。
- `PreviewApp.tsx`：独立交互预览，支持发送、停止、断线恢复、重置、切换、引用和只读来源。
- `preview.css`：全部限定在预览命名空间，长代码、表格和窄窗口不撑破布局。
- `__tests__/`：Node 内置测试运行器，覆盖 26 组状态和安全回归。

## 复现

### 状态机与构建

```bash
node src/renderer/src/conversation-preview/__tests__/run-tests.mjs
pnpm typecheck
pnpm exec vite build --config src/renderer/src/conversation-preview/vite.config.mts
```

### 真实 Electron 预览

先执行上面的 Vite 构建，再运行：

```bash
pnpm exec electron src/renderer/src/conversation-preview/host.cjs --remote-debugging-port=9225
```

预览宿主只加载 `out/conversation-preview/index.html`，启用上下文隔离、关闭 Node 集成并开启沙箱。不会连接真实模型或读取正式工作区。

在页面中可以：

1. 输入中文并发送，观察增量正文、长代码块、表格和技术内容。
2. 点击“停止生成”或“重置对话”，检查取消片段与旧 epoch 不再复活。
3. 点击“模拟断线”，再点“恢复连接”，从已有 partial 继续而不是重新生成。
4. 在实验室 A/B、知墨/研发员/审查员之间快速切换，检查独立草稿、未读与阅读位置。
5. 点击“引用与来源”，查看只读模拟资料和独立模拟任务回执。
6. 缩小窗口，检查长代码和表格的横向滚动。

## ChatPort 替换说明

`ConversationStore` 只依赖注入的 `ResettableChatPort`，预览 UI 不直接依赖替身。正式接入时保持同一接口：

```ts
interface ChatPort {
  snapshot(target): Promise<ConversationSnapshot>
  subscribe(target, onEvent, onDisconnect): Promise<() => void>
  send(target, { clientMessageId, content }): Promise<ConversationSendReceipt>
  cancel(target, requestId): Promise<void>
}
```

接入方负责宿主预建会话、权限与真实 Runtime。替换时保留以下语义：

- 先订阅并缓存事件，再以首份有效快照建立 `contextEpoch`；0 和已有非零代次均可，不能自动重置或改写代次。后续以 `lastSeq` 补齐增量，重复 seq 直接忽略；缺号先缓存并重读快照，缺失序号到达后立即接续缓存，不按片段文本去重。
- 建立上下文后只接受当前 `contextEpoch`；新版本的重置事件优先清理正文、活动请求和引用，再重读快照，旧片段、旧订阅和旧快照不得覆盖新视图。
- `completed.text` 替换增量，每个请求只接受一个终态；取消和请求错误只更新对应的助手气泡，保留院长原话、ID 和已发送状态。真正的请求错误清除活动请求并展示安全摘要，允许用户之后主动发送。
- 每次主动发送使用 `crypto.randomUUID()` 生成跨 Store 实例唯一的 `clientMessageId`，同一次发送的传输重试才复用原值。服务端按目标、上下文代次和发送编号去重，同范围同号不同内容拒绝；服务端用户消息 ID 与客户端编号独立，发送回执晚到不重复创建气泡。
- `client-message-conflict` 等业务拒绝保留在线状态并展示安全原因；`connection-lost`、`outcome-unknown` 和 `network-error` 才进入传输离线状态。回执丢失后通过重连快照恢复原请求，不自动重发。
- 暂时断线只通过 `onDisconnect` 表达，不产生请求终态。保留 partial 和活动请求，重连重新订阅并核对快照；最后一条增量按原 seq 重放。订阅失败时捕获异常，经版本校验后恢复 offline 和安全提示，网络恢复后可再次手动重连。
- `reset`/`dispose` 是预览扩展接口，用于 context reset 和资源清理；真实适配器应提供同等生命周期行为。
- 用量、凭据、角色和权限不从预览界面输入，正式宿主负责。

## 验证证据

- `evidence/KM-002/r1/wide.png`：1440×900 内容区，长 Markdown、表格、代码和引用。
- `evidence/KM-002/r1/narrow.png`：820×640 内容区，检查窄窗与长内容滚动。
- `evidence/KM-002/r1/report.json`：测试命令、实际结果和截图布局记录。

第 2 轮动态证据归档在 `/Users/lv/codex-workspace/blackboard/kimi/evidence/KM-002/r2/`。在 Office 根目录复跑：

```bash
node --experimental-transform-types /Users/lv/codex-workspace/blackboard/kimi/evidence/KM-002/r2/dynamic.mjs
node --experimental-transform-types /Users/lv/codex-workspace/blackboard/kimi/evidence/KM-002/review-r1/port.mjs
```

`dynamic.log` 记录首片、原 seq 重放、恢复后的中间帧、完成、重置和回执隔离。第 2 轮永久测试额外覆盖连续同文、缺号重同步、外部重置、旧快照/旧错误迟到以及跨实验室回执归属。

第 3 轮证据归档在 `/Users/lv/codex-workspace/blackboard/kimi/evidence/KM-002/r3/`。在 Office 根目录复跑：

```bash
node --experimental-transform-types /Users/lv/codex-workspace/blackboard/kimi/evidence/KM-002/review-r2/edge.mjs
node /Users/lv/codex-workspace/blackboard/kimi/evidence/KM-002/r3/browser.mjs
```

`browser.mjs` 使用本机已有 Playwright 和无头 Chromium，仅加载本机回环上的独立预览产物，输出停止、断线和恢复后的界面图。永久回归同时覆盖首片前后取消、请求终态错误、断线无终态、缺失事件补到后的缓存接续，以及错配目标的全操作拒绝。

第 4 轮联合证据归档在 `/Users/lv/codex-workspace/blackboard/kimi/evidence/KM-002/r4/`。复跑真实 DS-002 端口的离线联合测试：

```bash
sh /Users/lv/codex-workspace/blackboard/office-conversation-review-v1/run.sh
```

该脚本创建临时副本并运行八项联合场景和一项服务端撤权对照。视图侧永久测试另行覆盖首份快照前的零代次事件、已有非零代次、保留服务重建 Store 后的同文/异文发送、业务拒绝、首次重连失败再试和回执丢失不重发。`r4/browser.log` 与三张界面图记录第 4 轮无头界面回归。

## 限制

本轮是离线交互预览，不是正式 Runtime 接线，不发起真实模型请求，不执行任务、审批或命令。没有使用真实凭据，也没有验证真实 Electron 生产授权、系统目录选择器或真实模型错误格式。
