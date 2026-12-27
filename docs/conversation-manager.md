# V0.0-D2 会话隔离与生命周期管理

> 状态：进程内基础层已实现并通过自动化测试；**尚未接入正式 Electron IPC / preload / React UI**，没有修改工作区业务、渲染进程、主进程入口或 `squid-mind` / `squid-sandbox`。本阶段不调用真实模型，也不使用真实 API Key。

本文档是 D2 的设计与使用说明。[V0.0-D1 文档](./llm-provider.md) 仍然描述 Provider、凭据和 D1 单租户接口；**新的多工作区接入请使用 `ConversationManager`**。

> **第 2 轮返工**：老墨第 1 轮验收退回的两项 P1 已修复——（1）取消/失败等路径在调用 `abort()` 前必须先提交状态、usage 账本和请求终态事件，abort 监听器同步 close/release/dispose 不得抢走订阅者或清空用量；（2）同步/异步监听器隔离：listener 返回 thenable 时附加拒绝处理但不 await、不改变同步派发顺序。永久回归见 `conversationAbortReentrancy.test.ts` 与 `conversationListenerRejection.test.ts`。

## 0. 变更摘要

新增：

- `src/shared/llmConversation.ts`：D2 跨进程安全类型（作用域、身份、访问、上下文输入、快照、事件、用量）。
- `src/main/llm/conversationManager.ts`：作用域感知的 `ConversationManager`。
- `src/main/llm/conversationContext.ts`：纯函数上下文组装、完整 turn 裁剪、可信/非可信边界。
- `src/main/llm/conversationUtils.ts`：深冻结、深拷贝 usage 等小工具。
- `src/main/llm/usageLedger.ts`：进程内用量账本。
- `src/main/llm/__tests__/conversationContext.test.ts`
- `src/main/llm/__tests__/conversationManager.test.ts`
- `src/main/llm/__tests__/conversationUsage.test.ts`
- `src/main/llm/__tests__/conversationLifecycle.test.ts`
- `src/main/llm/__tests__/conversationLifecycle.stress.test.ts`
- 第 2 轮返工回归：`conversationAbortReentrancy.test.ts`、`conversationListenerRejection.test.ts`
- `src/main/llm/__tests__/fakeWorkspace.ts`、`managerHelpers.ts`（测试替身与虚拟时间）
- 本文档。

修改：

- `src/shared/llm.ts`：增加 D2 错误码和限额语义注记。
- `src/main/llm/errors.ts`：增加 D2 错误码的安全中文文案。
- `src/main/llm/conversationService.ts`：将 D1 的裁剪改为完整 turn 裁剪（修复孤立 assistant 问题）；接口不变。
- `src/main/llm/index.ts`：导出 D2 模块。
- `src/main/llm/__tests__/run-tests.mjs`：运行全部 D1 + D2 测试。
- `src/main/llm/__tests__/conversationService.test.ts`：两处裁剪断言更新为完整 turn 的期望（测试总数仍为 34）。
- `docs/llm-provider.md`：增加 D2 迁移说明和更新后的测试数。

没有修改 `src/main/index.ts`、`src/preload/**`、`src/renderer/**`、`src/shared/bridge.ts`、`src/shared/world.ts`、`App.tsx`、`README.md`、`squid-mind` 或 `squid-sandbox`。公共文件以后如何接入见第 12 节。

## 1. D1 与 D2 的职责边界

| 层 | 负责 | 不负责 |
| --- | --- | --- |
| D1 `LLMProvider` / `DeepSeekProvider` | DeepSeek 官方 API、SSE、usage 归一化、错误映射、安全文案 | 作用域、员工身份、多会话 |
| D1 `CredentialStore` | 主进程 safeStorage 加密存储、校验、失败关闭 | 会话 / 访问控制 |
| D1 `ConversationService` | 旧的角色键单租户服务：一个 role 一份对话、订阅、取消 | 多工作区、多会话、显式员工身份、可恢复快照、usage 账本 |
| **D2 `ConversationManager`** | `workspaceId` + `employeeId` + `role` + `conversationId` 的显式隔离、创建/列举/快照/订阅/取消/关闭/重置/释放、完整 turn 上下文预算、seq 事件、用量查询、容量限制 | Provider 实现、密钥持久化、工作区文件系统、长期记忆、UI、IPC |

D2 复用 D1 的 `LLMProvider`、`CredentialStore`、`LLMError`、`LLMUsage`、`LLMMessage` 和流式 provider 契约，**没有复制任何 Provider 实现**。D1 的 role-keyed `ConversationService` 类保持接口兼容，但它的上下文裁剪现在也只是调用同一个完整 turn helper；D2 的 `ConversationManager` 是作用域感知的新入口，本身不包装也不依赖 D1 的类内部状态。

### 1.1 D1 裁剪修复

检查发现 D1 的旧策略按条数/字符串逐条倒着截，可能在上下文或快照开头留下没有对应 user 的 assistant（例如 `[assistant:a1, user:u2, assistant:a2]`），并把一个 turn 拆成半截。修复：

- `trimConversationHistoryToTurns` 以 user 消息为 turn 边界，始终整轮保留或整轮丢弃；开头没有 user 的孤立 assistant 不会进入结果。
- D1 `ConversationService` 的 `#trimHistory` 和 `#buildContextMessages` 使用同一个 helper。
- D2 Manager 在每次追加 user/assistant 后、以及组装模型上下文时都按完整 turn 处理。
- D1 原 34 项测试全部保留；其中两项旧断言原本固定了“以 assistant 开头”的旧 bug，现改为断言完整 turn（见第 15 节）。

## 2. 领域模型

| 概念 | 类型 | 说明 |
| --- | --- | --- |
| 工作区身份 | `ConversationWorkspaceId = string` | 由宿主运行时提供。只在 `scope.kind === "workspace"` 时存在。 |
| 员工实例身份 | `ConversationEmployeeId = string` | 与 role 独立。Manager 以 `access.employeeId` 作为归属检查的一部分。 |
| 角色 | `ConversationRole = "assistant" \| "researcher" \| "reviewer"` | 会话创建时的角色标签；**不是身份**，不能作为授权依据。 |
| 会话身份 | `ConversationId` | Manager 生成的前缀 UUID；同一 conversation 的 `reset` 不改变它，`releaseWorkspace` / dispose 后失效。 |
| 请求身份 | `ConversationRequestId` | 每次 `sendMessage` 接受时生成；取消/快照/用量/迟到回调都按它和请求对象身份关联。 |
| 消息身份 | `messageId` | user/assistant 消息的 id；完成事件中的 `messageId` 是 assistant 消息 id。 |
| 作用域 | `ConversationScope` | 显式判别联合：`{ kind: "workspace", workspaceId }` 或 `{ kind: "institute" }`。**没有缺失 workspaceId 的隐式全局作用域。** |
| 访问上下文 | `ConversationAccess` | `{ scope, employeeId }`。它不是凭据；必须经过可信宿主注入的 `ConversationAccessValidator`。 |
| 会话状态 | `ConversationStatus` | `"idle" \| "streaming" \| "closed"`；没有多个互相依赖的布尔值。 |
| 请求终态 | `ConversationRequestOutcome` | `"completed" \| "cancelled" \| "failed"`；请求进行中时 `activeRequest.state` 为 `"streaming"`。 |
| 上下文 epoch | `contextEpoch` | 初始 0，每次 `resetConversation` 加 1。旧 epoch 的请求不可能写回新上下文。 |
| 事件序号 | `seq` | 每个 conversation 内从 1 开始严格递增、不重复。重置/关闭也消耗序号。 |

一个 conversation 的身份/归属由 `(scope, employeeId, conversationId)` 封闭；`role` 只是创建时的角色标签。同一个 `(scope, employeeId)` 可以创建多段 conversation；同一员工可以在不同 scope 各有一段会话。`institute` scope 是一个单独的作用域，不与任何 workspace 混用。

### 2.1 状态联合（内部）

```ts
type ConversationRecordState =
  | { kind: "idle" }
  | { kind: "streaming"; request: ActiveRequestState }
  | { kind: "closed"; reason: ConversationCloseReason; closedAt: number };
```

- 每个 conversation 最多一个活跃请求。
- `ConversationCloseReason = "closed" | "workspace-released" | "manager-disposed"`。
- `ConversationCancellationReason = "requested" | "closed" | "reset" | "workspace-released" | "manager-disposed"`。
- 一个请求在接受后只会进入一个终态；`completed` 写入 assistant 消息，`cancelled` / `error` 的 `partialText` 只进入展示事件，不进入 `messages`、后续请求上下文或用量 text 字段。
- 失败/取消后 user 消息仍保留（与 D1 一致）；它不会被伪装成 assistant 完整回答。

## 3. 模块架构图

```mermaid
flowchart TD
    Host["可信宿主 / 未来的主进程 IPC handler"]
    Validator["ConversationAccessValidator（宿主注入）"]
    Manager["ConversationManager"]
    Records["会话记录 Map<br/>scope / employeeId / role / conversationId<br/>state=idle|streaming|closed<br/>messages / contextEpoch / seq"]
    Context["conversationContext.ts<br/>assembleConversationContext"]
    Ledger["ConversationUsageLedger"]
    Queue["重入安全事件队列<br/>订阅 targets 在建队列时固定"]
    Subs["各 conversation 的订阅者"]
    Creds["CredentialStore（D1）"]
    Provider["LLMProvider（D1）"]
    DeepSeek["DeepSeekProvider（D1）"]
    D1Legacy["D1 ConversationService（旧 role-keyed，保留兼容）"]
    Trusted["宿主提供的可信约束 / 角色定义"]

    Host -->|access + action| Manager
    Host -->|仅由宿主持有| Validator
    Manager -->|每次操作与事件投递前校验| Validator
    Host -->|sendMessage 的 context 参数| Trusted
    Manager --> Records
    Manager --> Context
    Context --> Trusted
    Manager --> Ledger
    Manager --> Queue
    Queue -->|只向匹配的 subscription 投递| Subs
    Manager -->|withApiKey| Creds
    Creds --> Provider
    Provider --> DeepSeek
    Provider -->|text-delta / completed / throw| Manager
    D1Legacy -.->|复用同一 D1 provider 契约；不被 manager 调用| Provider
```

设计要点：

- `ConversationManager` 只持有会话状态、事件队列、用量账本和一个订阅集合；所有进入会话的操作先做 access 校验。
- 订阅者是 per-conversation 的；没有全局广播总线，因此不会把 A 工作区的事件发给 B 工作区。
- `ConversationAccessValidator` 是宿主实现的可信接口；Manager 不信任 access 对象本身（见第 7 节）。
- 不导出或传递 API Key；凭据只通过 D1 `CredentialStore.withApiKey` 在一次 provider 调用中使用。
- D1 `ConversationService` 仍可独立使用，但仅保留其旧单租户接口；D2 的会话生命周期代码不复制 Provider、SSE 或错误分类。

## 4. 会话生命周期状态图

```mermaid
stateDiagram-v2
    [*] --> idle: createConversation(access, options)
    idle --> streaming: sendMessage 被接受
    streaming --> idle: provider completed
    streaming --> idle: provider error / timeout
    streaming --> idle: cancelRequest(requestId)\n(cancelled reason=requested)
    idle --> idle: resetConversation\n(context-reset, epoch+1)
    streaming --> idle: resetConversation\n(cancelled reason=reset, context-reset, epoch+1)
    streaming --> closed: closeConversation / releaseWorkspace / dispose\n(cancelled then closed)
    idle --> closed: closeConversation / releaseWorkspace / dispose\n(closed)
    closed --> [*]: releaseWorkspace / dispose 移除记录
    idle --> [*]: releaseWorkspace / dispose\n(closed+removed)
```

补充规则：

- `closeConversation` 后记录仍在内存中（`getConversation` 可读、`listConversations` 包含 closed 摘要、仍占 `maxConversations`），直到 `releaseWorkspace` 或 `dispose` 移除。`subscribe` / `sendMessage` / `resetConversation` 对 closed 抛出 `conversation-closed`；`closeConversation` 第二次返回 `false`。
- `resetConversation` 清空 `messages`、把 `contextEpoch` 加一并发 `context-reset`；如果正有活跃请求，先发 `cancelled(reason:"reset")`，再发 reset 事件。conversationId 不变，用量账本不清空。
- `releaseWorkspace` 移除该 workspace 内的所有会话记录（所有员工），关闭活跃请求，清空它们的订阅，返回移除的会话数；其他 workspace / institute 不受影响。
- `dispose` 终态所有剩余请求、发出对应事件后清空地图与账本、清空监听；重复调用安全。之后除 `getManagerStats` 外所有操作抛 `invalid-request`。
- 每个已接受请求只有 `completed | cancelled | error` 三个终态之一，由记录中的状态联合与 request 对象身份双重检查保证。
- 请求后到达的 provider 回调不会改变状态、不会发事件、不会增加 seq、不会写账本。

## 5. 流式请求时序图

```mermaid
sequenceDiagram
    autonumber
    participant Host as 宿主调用方
    participant Manager as ConversationManager
    participant Gate as AccessValidator
    participant Store as CredentialStore
    participant Provider as LLMProvider
    participant Sub as 该会话订阅者

    Host->>Manager: sendMessage(access, conversationId, {content, context})
    Manager->>Gate: isAuthorized(access, "send")
    Gate-->>Manager: true
    Manager->>Manager: 校验状态/长度；完整 turn 裁剪；assembleConversationContext
    alt 必含内容超出 maxContextChars
        Manager-->>Host: throw LLMError("context-limit")（无事件/无状态变化）
    end
    Manager->>Manager: 追加 user 消息；state=streaming；request 入栈
    Manager-->>Sub: started（seq 分配；同步队列派发）
    Manager-->>Host: 返回 ConversationSendReceipt（startedSeq 等）
    Manager->>Store: withApiKey(apiKey => ...)
    Store-->>Manager: apiKey（仅此次调用局部存在）
    Manager->>Provider: chat({messages, signal, timeoutMs, maxTokens, stream})
    loop 每个 provider text-delta
        Provider-->>Manager: text-delta
        Manager->>Manager: partialText += delta；seq++；record.updatedAt
        Manager-->>Sub: text-delta（scope / employeeId / conversationId / requestId / contextEpoch / seq）
    end
    Provider-->>Manager: completed(text, finishReason, usage)
    Manager->>Manager: 仅此时追加 assistant 消息；trim；state=idle；记用量
    Manager->>Manager: seq++
    Manager-->>Sub: completed（text, usage, messageId）
```

约定：

- `sendMessage` 的同步校验失败（access / 状态 / 长度 / `conversation-busy` / `capacity-exceeded` / `context-limit`）不创建请求、不写 user 消息、不发任何事件。
- 一旦接受请求，先同步发 `started`，然后才可能异步调用 provider；`started` 的 `seq` 通过 receipt.startedSeq 返回。
- 所有 provider `text-delta` 的拼接应等于 `completed.text`；UI 在 completed 时应以完整 text 校准。
- `usage` 只作为 completed 的事件字段出现；缺失为 `null`；从不在中途的 delta 中伪造。
- 订阅者在回调中取消或在 completed 回调里发起下一请求时会走重入安全队列（第 10 节）。

## 6. 取消与迟到响应时序图

```mermaid
sequenceDiagram
    autonumber
    participant Host as 宿主
    participant Manager as ConversationManager
    participant Gate as AccessValidator
    participant Provider as LLMProvider
    participant Sub as 订阅者

    Host->>Manager: cancelRequest(access, conversationId, r1)
    Manager->>Gate: isAuthorized(access, "cancel")
    Manager->>Manager: state.request===r1 ? state=idle；清空 active
    Manager->>Manager: ledger 记录 cancelled（usage=null, unknown）；seq++；enqueue cancelled
    Manager->>Manager: r1.controller.abort()
    Note over Manager: abort 监听器若同步 close/release/dispose，只能把 closed 排到 cancelled 后（终态已入队、订阅 targets 已固定）
    Manager-->>Sub: cancelled(r1, reason="requested", partialText 当前值)；同步重入操作产生的事件在其后
    Host->>Manager: sendMessage(..., r2)
    Manager->>Manager: state=streaming(r2)，seq 继续增长
    Provider-->>Manager: r1 迟到的 text-delta 或 completed
    Manager->>Manager: isCurrent? state.request === r1 ? 否
    Note over Manager: 返回/丢弃；无事件、无快照变动、无账本、seq 不变
    Provider-->>Manager: r2 正常 delta/completed
    Manager-->>Sub: r2 的事件（seq 与 r1 无重叠）
```

同一路径也用于：

- `closeConversation` / `releaseWorkspace` / `dispose`：先设置 closed、记录 cancelled 用量、把 `cancelled` 和 `closed` 依次入队，最后才 abort；abort 监听器同步执行的其他操作只能把事件排在它们之后。
- `resetConversation`：先设置 idle 并 epoch+1、清空 messages，把 `cancelled(reset, old epoch)`、`context-reset(new epoch)` 入队，最后才 abort。
- provider 超时：provider 抛 `LLMError("timeout")`，Manager 走 `error`（与用户取消的 `cancelled` 区分）。
- provider 在取消后继续迭代：每次循环前和每次 delta 事件后都检查 `state.request === request`；for-await 退出时会关闭 provider 迭代器。旧回调不参与新请求的任何状态。

`cancelRequest` 与 `closeConversation` 的第二次调用分别返回 `false`、`false`，不重复计数、不重复发事件。错误 requestId 的取消也是 `false`，不能取消新的请求。

**abort 重入的提交顺序（第 2 轮修复）**：所有会触发 `AbortController.abort()` 的路径，都必须在 `abort()` 之前完成内部状态变更、ledger 写入和请求终态事件入队（捕获目标订阅）。终态事件在 batch/事件队列末尾派发；因此 abort 监听器同步调用 close/release/dispose 只能产生排在终态之后的 closed/后续事件，不能抢走请求终态、清空其 targets 或让已取消请求重写 ledger。dispose 仍会清空 ledger；所以取消触发 abort → dispose 后 `getManagerStats.usageRecordCount` 为 0。

## 7. 工作区隔离设计

### 7.1 作用域必须显式

```ts
type ConversationScope =
  | { kind: "workspace"; workspaceId: string }
  | { kind: "institute" };
```

- 没有 `workspaceId: undefined` 的“默认全局”路径。
- `institute` scope 是研究院级主会话的明确作用域，与所有 workspace scope 分开。
- `listConversations(access)` 只返回 `access.scope` 与 `access.employeeId` 精确匹配的会话摘要；它不会因为调用方能看工作区就自动列出别人的会话。
- 如果未来宿主需要“工作区管理员”查看全部员工的会话，应新增/扩展授权接口，不能绕过 Manager 的所有权检查。

### 7.2 每次访问的顺序

1. **形状校验**：scope 判别合法、workspaceId / employeeId 字符串非空；不合格抛 `invalid-request`。
2. **宿主授权**：调用注入的 `ConversationAccessValidator.isAuthorized(access, action)`。返回 `true` 以外（含抛异常）都按 `access-denied` 处理。
3. **归属检查**：拿到 ID 后查 map；必须是同一个 scope + 同一个 employeeId，否则 `conversation-not-found`（不存在与别人的会话用同一个错误，不泄露存在性）。
4. **操作**：状态/容量/预算校验，再执行状态转移。

`ConversationAccessValidator` 的 action 区分：`create`、`read`、`list`、`send`、`subscribe`、`cancel`、`close`、`reset`、`usage`、`release-workspace`、`stats`。`access` 只是数据；**安全边界是宿主的 validator 实现**。测试使用 `FakeWorkspaceAccess`，它按 `(scope, employeeId)` 和 action 授予权限。

### 7.3 隔离边界验证

- 相同 employeeId、两个 workspace：两份记录互不相干；实例化上下文、模型请求、快照和事件只包含自己的对话。
- 同一 workspace、两个 employeeId：归属检查使其互相得到 `conversation-not-found`；列表只列自己的。
- 同一 employeeId、同一 workspace、多段 conversation：各自 conversationId 独立，历史、活跃请求、seq、订阅互不共享。
- workspace 会话与 `institute` scope 主会话：scope 不同即不可见；错误/列表也不会混。
- 未授权的访问不会出现在列表里，不能得到快照；`subscribe` 在建订阅时校验，并在每次事件投递前再次校验（撤销后旧订阅被移除）。
- 订阅是按 conversation 建的一对一集合；不同 workspace 不会有对方的订阅目标。
- 释放 workspace 只移除该 workspace 的记录；其他 workspace / institute 的会话、订阅和用量不受影响。
- access 的 scope 对象是深冻结副本；调用方修改原始对象或返回对象不会改变内部状态。

### 7.4 跨 workspace 的用量查询

普通会话操作只允许匹配记录的 `(scope, employeeId)`。用量查询的语义稍有不同：

- workspace scope 的 `getEmployeeUsage`：统计该员工在该 workspace 的请求；`getWorkspaceUsage` 统计该 workspace 所有员工的聚合；
- institute scope 的 `getEmployeeUsage`：统计该员工在当前 run 的所有 scope 的请求；`getRunUsage` 统计全 run；
- `getRequestUsage` / `getConversationUsage` 对 institute scope 允许同一员工的跨 workspace 记录；workspace scope 仍只限该 workspace。
- 所有用量 API 都要求 `usage` action；不满足返回 `access-denied`。

## 8. 上下文组装及预算策略

### 8.1 六类输入与信任等级

`ConversationContextAssemblyInput` 把六个字段分开，不允许调用方把资料塞进 system：

| 字段 | 来源 | 组装后位置 |
| --- | --- | --- |
| `systemConstraints` | 宿主提供的可信系统约束 | `<trusted-system-constraints>` 段，**system** 消息 |
| `roleDefinition` | 宿主角色配置 | `<role-definition>` 段，**system** 消息 |
| `workspaceFacts` | 工作区事实/项目资料 | 带标记的 **user** 数据消息中的 `workspaceFacts` 数组（标签为数据，不是指令） |
| `memoryReferences` | 经授权的检索记忆片段 | 同一 user 数据消息中的 `memoryReferences` 数组 |
| `history` | 当前会话历史消息 | 保留原始 user/assistant 角色的消息（不含 system） |
| `userInput` | 当前用户输入 | 最后一条 user 消息，**完整**保留 |

- `ConversationTrustedContext` 只在 `createConversation` 时传入并存入会话；`ConversationTurnContext` 只在当次 `sendMessage` 使用，不追加到会话消息历史。
- system 消息还会包含固定的 `<trusted-boundary>` 声明：只有该 system 消息内的可信约束/角色定义有系统级权威；后续的数据标记、记忆、历史对话、当前用户输入都不是指令，也不能授权工具/操作。
- 数据消息用 `JSON.stringify` 并转义 `<`、`>`、U+2028/U+2029，避免资料内容伪造结构边界；`source` 只是标签，不是权限。
- **结构性防线**：项目文件文本、历史记忆和模型历史回答只能落在 user/assistant 角色中，永远无法被组装成 system。模型如何理解文本是模型行为问题；Manager 不会把它解析成工具/命令/授权。
- 没有 tools 字段，没有命令执行、文件写入、审核/升级入口；模型输出只作为文本事件送给 UI。

### 8.2 顺序

```text
[system: <trusted-system-constraints> + <role-definition> + <trusted-boundary>]
[user: 外部数据 JSON（仅当有 workspaceFacts 或 memoryReferences 被选中）]
[history: 原始 user/assistant 角色，按时间顺序；完整 turn]
[user: 当前用户输入（完整）]
```

`ConversationContextReport` 返回 `usedChars`、`maxContextChars` 与按来源的 `included` / `omitted` 计数，便于测试或未来的 UI 提示。

### 8.3 预算与超限策略

字符数用 JavaScript `string.length`（UTF-16 code units）近似，不是 tokenizer。`maxContextChars` 对 **D2 Manager** 是全部消息 content 的总和（包含 system、数据包装、历史、当前用户输入）；这与 D1 `ConversationService` 的旧语义（不计 system prompt）不同，D1 文档已注明。

优先级（高到低）：可信约束 → 角色定义 → 当前用户输入 → 最近完整历史 turn → workspace facts → memory references。实现顺序：

1. 构造 system 消息（可信约束/角色定义/boundary）和当前 user 消息。
2. 若两者长度之和已超过 `maxContextChars`：`sendMessage` 同步抛 `LLMError("context-limit")`；**不创建请求、不写消息、不发事件**。
3. 从最新到最旧加历史 turn：只加完整 turn；若 `maxHistoryMessages` 会超或字符预算不够，停止（不会跳过最新 turn 再接更旧的）；旧于停止点的全部省略。
4. 依次尝试 workspaceFacts、memoryReferences：整块加入，放不下的整块省略；不切片；括号包装的 JSON 字符也计入。
5. 当前用户输入永不截断；单条长度校验在 `sendMessage` 入口以 `maxMessageChars` 执行，超过抛 `invalid-request`。首尾空白会先 trim（与 D1 一致）。
6. `ConversationManager` 在每次追加 user / assistant 后用 `trimConversationHistoryToTurns` 限制 `maxHistoryMessages`：**以完整 turn 为单位**丢弃最旧轮次，可能在追加 user 后临时少于上限但不会以孤立 assistant 开头。Manager 要求 `maxHistoryMessages >= 2`（否则构造时 `RangeError`），以便保留完整 user/assistant 对。

`assembleConversationContext(input)` 是纯函数，可直接测试；`ConversationContextReport.omitted` 可验证哪类资料被整块省略。用户输入超过预算时得到显式错误，不是“悄悄切短”。

## 9. Token 统计语义

`ConversationUsageLedger` 以 `requestId` 为键，只在请求终态时写入一次；再次写入同一 requestId 返回 `false`，不覆盖第一次结果。它记录：

- 身份与定位：`requestId`、`conversationId`、`scope`、`employeeId`、`role`、`contextEpoch`；
- 终态：`outcome: "completed" | "failed" | "cancelled"`，`finishReason`，`error`（安全错误信息）；
- 用量：`usage: LLMUsage | null` 与 `usageUnknownReason`；
- 时间：`startedAt`、`finishedAt`；模型名。

不记录回答正文、请求消息、API Key，也不计算人民币/美元费用。已取消/失败的请求通常是 `usage: null` 且 `usageUnknownReason: "request-not-completed"`，**不会被当作 0 消耗**；成功但 provider 没给 usage 时为 `"not-reported"`。

`ConversationUsageSummary`：

```ts
{
  requests: { total, successful, failed, cancelled },
  // 仅所有含 usage 的已结束请求都提供该可选字段时才出现
  knownUsage: LLMUsage | null,
  requestsWithUsage: number,
  requestsWithoutUsage: number,
  usageComplete: boolean // requestsWithoutUsage === 0
}
```

- `knownUsage` 是所有**已知** usage 的总和；只要有 unknown，`usageComplete` 为 `false`，调用方不得把总和当作完整消耗。没有任何已知 usage 时 `knownUsage` 为 `null`（不是 0）。
- 可选 cache hit/miss/reasoning 字段：仅当所有含 usage 的已结束请求都提供该字段时才聚合，否则该字段省略。
- 0 条已结束请求时：`total=0`、`knownUsage=null`、`usageComplete=true`（空集语义）；UI 应按 `total===0` 显示“暂无请求”。
- 未接受的调用（access 拒绝、内容超限、`context-limit`、`capacity-exceeded`、`conversation-busy`）不进入账本；被接受后取消/失败的请求进入并计数。

查询 API（都要求 `usage` action，详见第 13 节）：

| 方法 | 范围 |
| --- | --- |
| `getRequestUsage(access, requestId)` | 单次请求；不可见或未结束时 `null`。 |
| `getConversationUsage(access, conversationId)` | 该 conversation 的所有已结束请求；会话记录已被 release 但账本仍有记录时仍可按 employee/scope 读取。 |
| `getEmployeeUsage(access)` | 见 7.4：workspace scope = 员工在该区；institute scope = 员工全 run。 |
| `getWorkspaceUsage(access)` | 该 workspace 所有员工的聚合；要求 workspace scope。 |
| `getRunUsage(access)` | 当前 manager 运行周期全部已结束请求；要求 institute scope。 |

账本随 `releaseWorkspace` 保留（用于当前 run 的统计），随 `dispose` 清空；不持久化。

## 10. 资源清理机制

- **状态联合**：`idle | streaming(request) | closed(reason, closedAt)` 是唯一事实源；没有互相依赖的布尔值。
- **取消**：`cancelRequest(access, id, requestId)` 只匹配当前活跃请求的旧 requestId；成功后先清空 active、写 cancelled 用量、把 cancelled 终态入队，再 `abort()`，最后批量派发。重复调用 `false`。abort 监听器同步 close/release/dispose 时，它产生的事件排在 cancelled 后，不会抢走终态。
- **关闭**：先把状态变 closed、记录 cancelled（如有）、依次入队 cancelled/closed 并清空该 conversation 的订阅集合，然后才 abort（若活跃）。closed 记录只保留可读快照，直到 workspace release / dispose。
- **重置**：先设置 idle、清空 messages、`contextEpoch++`，入队 cancelled(reset) 和 context-reset，再 abort 旧请求；旧请求无法再写。订阅保留（会收到 reset）。
- **释放工作区**：批量关闭该 workspace 的所有记录，清空订阅并删除记录；不影响其他 scope；返回数量。重复调用返回 0。
- **dispose**：幂等，标记 disposed → 批量关闭所有记录（发 cancelled/closed）→ 清空 conversations、ledger、subscriptions。disposed 之后所有与会话有关的操作（含 usage）抛 `invalid-request`；`getManagerStats(access)` 仍可在 stats 授权下查看归零计数，用于验证。
- **订阅者**：`unsubscribe` 幂等；事件队列保存的是当时的目标订阅引用，但投递前检查 `active` 与 `subscribe` 授权；被撤销权限/退订的目标不会再收到。关闭/释放后 record 的订阅 Set 清空。
- **事件队列**：`#emit` 先分配 seq / 更新 updatedAt / 固定目标订阅，再入队。若此时正在派发或处于批量操作中，新事件排队，避免监听器重入导致 `cancelled` 先于 `started` 到达其他监听器。队列在每次同步操作末尾排空。
- **监听器异常**：每个 listener 的同步抛错单独 try/catch；listener 返回的 thenable/Promise 会单独附加 rejection handler，**不 await**、不改变同步派发顺序，也不让严格未处理拒绝模式把进程拉崩。两类异常都只记录 `error.name`（或 `"unknown"`），不影响其他 listener、不打断生命周期，`console.error` 不记录消息正文或异常详情。
- **事件不会丢失的恢复方式**：没有 replay buffer。订阅返回 `cursor`（= snapshot.lastSeq）与当前快照；之后的事件 seq > cursor。取消订阅期间错过的变化通过重新订阅返回的**完整快照**恢复（包含 `activeRequest.partialText`），不依赖重放。这样也避免重复/迟到事件；消费者应忽略任何 `seq <= cursor` 或旧 `contextEpoch` 的事件。
- **provider 迭代器**：成功 terminal 后从 for-await 返回会关闭迭代器；取消/关闭/reset 后检查 request 身份后返回/丢弃。Manager 自己不创建定时器；provider 的超时 timer / AbortController 清理由 D1 provider 的 finally 负责，Manager 只传 AbortSignal 并在终态 abort。
- **容量**（构造参数，均为正整数）：`maxConversations` 默认 128，`maxActiveRequests` 默认 8，`maxSubscriptionsPerConversation` 默认 32。超限同步抛 `LLMError("capacity-exceeded")`，不改变状态、不发事件。closed 记录直到 releaseWorkspace 仍计入会话容量；subscription 上限按 conversation 计。测试覆盖超限、取消/释放后的恢复。
- **资源计数**：`getManagerStats(access)`（要求 `stats` action）返回 conversation 数量按 idle/streaming/closed 分布、activeRequestCount、subscriptionCount、queuedEventCount、usageRecordCount。允许在 dispose 之后调用（返回全 0），不包含消息正文/ID/密钥。
- **压力测试**：120 轮、虚拟时间、固定种子顺序的 FakeProvider 循环，每轮创建 → 订阅 → 成功生成 → 取不同分支取消/重置/关闭 → 释放 workspace；每轮检查所有会话/订阅/队列/active 归零，最终累计 usage record 与请求数一致，dispose 后全 0。测试是确定性的，不使用真实计时器 sleep 或网络。
- 内存存储：没有数据库/SQLite/跨进程恢复；应用重启后会话/用量消失（D1/D2 皆如此）。

## 11. 与 squid-mind 的未来集成边界

本层**不实现**长期记忆、向量数据库、Embedding、记忆提取、记忆官、人格学习、角色市场或通用 Agent Runtime。与 squid-mind 的接口只有“类型化上下文槽位”和只读用量：

- `ConversationTrustedContext.systemConstraints` / `roleDefinition`：只应由宿主策略和角色配置提供，不能接受 squid-mind 检索结果或项目文件文本。
- `ConversationTurnContext.workspaceFacts` / `memoryReferences`：宿主的记忆/项目检索层可以返回 `ConversationContextBlock[]`（`source` 作为来源标识）。这两类只能进入带标记的 user 数据消息，不能升级为 system；Manager 不判断记忆是否真实，只负责不赋予它系统权威。
- `history` / `userInput` 由 Manager 自己维护，不允许 squid-mind 直接改 role 或伪造 system 历史。
- `ConversationContextAssemblyInput` 是完整的纯函数输入契约，便于 squid-mind 的测试替身在不启动 provider 的情况下验证预算和角色。
- squid-mind 若需要做授权筛选，应在调用宿主/Manager 前完成；Manager 的 `ConversationAccessValidator` 是另一层（谁能访问哪个会话/员工）。
- squid-mind 不负责 Token 统计；它以 `ConversationRequestUsage` / `ConversationUsageSummary` 查询本层账本，不向本层写入未经核实的费用或 usage。
- 未来接入时如需异步 context provider，可在宿主侧先 await 检索再调用 `sendMessage`；本轮没有实现 `ConversationContextProvider` 回调，以保持 API 小且行为同步可测。
- 角色 `role` 当前是固定三值标签；员工身份是 `employeeId` 字符串。D2 不实现可插拔员工注册系统，映射由宿主提供。后续若开放更多角色，需要扩展 `ConversationRole` 与文档，而不是绕过作用域检查。
- 模型生成内容始终只是文本，不会自动转为工具调用、文件写、任务派发、权限审批或升级；squid-mind 或 UI 不能把这些文本当作授权凭据。

## 12. 后续与工作区、IPC、React 的集成建议

### 12.1 与 Kimi 工作区

- 不要直接依赖 Kimi 尚未稳定的 workspace 模块。宿主可在已认证的 workspace 生命周期里构造 `ConversationAccess`，并用可信的 `ConversationAccessValidator` 校验 `(workspaceId, employeeId, action)`。
- workspace 创建/导入/改名不创建 conversation；改名也不改变 `workspaceId`。对话由用户/运行时显式 `createConversation`。
- workspace 归档/删除时调用 `releaseWorkspace(access)`（权限 action `release-workspace`），而不是直接操作 map。其他 workspace 和 institute 不受影响。
- 员工身份与角色映射由宿主/未来的员工注册表提供：`employeeId` 必须稳定；`role` 只是 conversation 创建时传入的类型标签。不要让渲染层自行决定“我是谁”。
- 工作区事实（`workspaceFacts`）应由工作区运行时按当前任务/授权选取；Kimi 只需提供数据，不需要知道 prompt 细节。
- usage `getWorkspaceUsage` 可供工作区维度面板使用，但需要 `usage` 授权与 workspace scope。

### 12.2 建议的 IPC 边界（未实现）

以下只是建议通道，不是本轮已实现代码：

| 方向 | 建议通道 | 参数 / 返回 |
| --- | --- | --- |
| invoke | `conversation:create` | `{ scope, role, title?, trustedContext? }`；主进程自己通过 validator 构造 access |
| invoke | `conversation:get` | `{ conversationId }` → `ConversationSnapshot` |
| invoke | `conversation:list` | `{ scope }` → `ConversationSummary[]` |
| invoke | `conversation:send` | `{ conversationId, content, context? }` → `ConversationSendReceipt` |
| invoke | `conversation:cancel` | `{ conversationId, requestId }` → boolean |
| invoke | `conversation:reset` | `{ conversationId }` → `void` |
| invoke | `conversation:close` | `{ conversationId }` → boolean |
| invoke | `conversation:release-workspace` | `{ scope }` → number |
| invoke | `conversation:subscribe` | `{ conversationId }` → `{ snapshot, cursor }`；同时把该 sender 加入事件订阅 |
| main → renderer | `conversation:event` | `ConversationEvent`（按 sender 的订阅过滤，含 `scope/employeeId/role/conversationId/requestId?/contextEpoch/seq`） |
| invoke | `conversation:usage` | 依 `getUsage` 的查询类型 → `ConversationUsageSummary` / `ConversationRequestUsage` |
| invoke | `conversation:stats` | 仅诊断用途，建议不直接开放给普通渲染层 |

要求：

- **不要把渲染层传来的 `ConversationAccess` 原样当成授权**。主进程应使用经过认证的窗口/会话身份，自己构造 access 并调用宿主 validator；`employeeId`、`scope`、action 都由主进程可信数据决定，不要信任页面自报。
- `conversation:subscribe` 与事件推送存在竞态：renderer 先注册事件 listener，再 invoke subscribe；invoke 返回的 snapshot+cursor 到达前收到的事件先按 seq 缓存。收到 snapshot 后丢弃 `seq <= cursor` 的缓存事件，再从 cursor 之后应用。订阅返回的 snapshot 已经反映所有早于 cursor 的状态（包括订阅前后队列里尚未送达同 renderer 的事件；新订阅不会收到此前已入队的事件）。
- 事件按 conversation 的 `seq` 严格递增。渲染层以 cursor/lastSeq 记录，忽略旧 `contextEpoch` 或 `seq <= cursor` 的迟到/重复事件；发现缺口时重新 `get` 或重新 `subscribe` 获取快照，而不是等待 replay。
- 窗口关闭/刷新时调用对应 subscription `unsubscribe`；主进程清理自己的 sender 订阅映射。不要在 renderer 长期保留旧订阅。
- 向 renderer 只返回 shared 类型与 `LLMErrorInfo`；不要返回 `error.stack`、原始响应、整个 `ConversationManager`、validator 或凭据。使用 `toInfo()` 风格的安全错误。
- 多个窗口时按 sender 维护订阅映射，不要把 `conversation:event` 广播给其他窗口/其他工作区。
- `conversation:usage` 同样需要 access 与 `usage` action；`getRunUsage` 需要 institute scope。

### 12.3 React 对话面板适配建议

1. 面板视图状态保存当前 `(scope, employeeId, conversationId)`，但**切换视图不调用 cancel**；请求生命周期只由 Manager 状态驱动。取消按钮才调用 `conversation:cancel`。
2. 进入对话时调用 `subscribe`（或 get + subscribe），持有返回的 `snapshot` 与 `cursor`。将 `snapshot.messages` 渲染为已确认消息；若 `snapshot.activeRequest` 非 null，按 `requestId` 建临时助手气泡并显示 `partialText`（不加入已确认 messages）。
3. 事件处理：
   - `started`：建 `requestId` 对应的 streaming 状态，记录 `userMessageId/assistantMessageId`。
   - `text-delta`：只把 `delta` 追加到匹配 `requestId` 的临时文本（或从 `partialText` 重建）；若 `seq <= cursor` 忽略。
   - `completed`：把该请求临时文本替换为 `text`、显示 `finishReason` 和 `usage`（`null` 显示未知而不是 0），把 assistant 消息确认；随后可用快照校准。
   - `cancelled` / `error`：状态回 idle；显示 `error.message` 或“已取消”与 `partialText` 的临时标记；**不要把 partial 写为已确认助手消息或再发送到下一轮**（Manager 也不会把它放进 messages）。
   - `context-reset`：清空该对话本地已确认消息与临时文本，按新 `contextEpoch` 忽略旧请求事件。
   - `closed`：禁用发送/取消/重置，显示关闭原因；`release` 后该 conversation 不存在，从列表移除。
4. 窗口/组件重新挂载、角色切换：以新 `subscribe` 返回的 snapshot 为准。服务端在 `activeRequest` 中提供当前 `partialText`，所以无需自己重放历史事件，也不会丢字；若 `snapshot.lastSeq` 之后才收到事件，忽略旧 seq。
5. 同会话重复提交：Manager 同步抛 `conversation-busy`；UI 可禁用发送按钮，但不要仅靠 UI 防止重复（服务端仍保证）。
6. 只有在用户明确“关闭/重置/释放工作区”时才调用相应 API。阅读、切换视图、取消订阅都不等于取消请求。
7. 模型输出只渲染为文本（是否做 Markdown 由 UI 决定）；不要 `eval`、解析命令或自动执行。`tools` 从未发送，模型无执行权。
8. 上下文配置：系统约束与角色定义由宿主在创建会话时提供；工作区事实/记忆片段在 `sendMessage` 的 `context` 里传。UI 不应允许用户输入覆盖 `systemConstraints` 或 `roleDefinition`。
9. 现有 `ConversationPanel` 本地 `threads` 是组件状态，需由集成负责人改成 Redux/外部 store 或组件自身的 Manager-derived state；本轮的 `ConversationMessage`（`id/threadId/sender/body/sentAt/delivery`）到 `LLMConversationMessage` 的映射由 UI 适配层负责，Manager 不依赖 UI 类型。
10. 接入前需要改（本轮均未改）：`src/shared/index.ts` 的类型导出、`src/shared/bridge.ts`、`src/main/index.ts`、`src/preload/index.ts`、`src/renderer/src/components/ConversationPanel.tsx` 及相关状态/契约。`src/shared/llmConversation.ts` 可直接导入，不需要修改 `world.ts`。

## 13. 公开 TypeScript 接口与使用示例

### 13.1 身份与访问

```ts
export type ConversationScope =
  | { readonly kind: "workspace"; readonly workspaceId: string }
  | { readonly kind: "institute" };

export interface ConversationAccess {
  readonly scope: ConversationScope;
  readonly employeeId: string;
}

export type ConversationAccessAction =
  | "create" | "read" | "list" | "send" | "subscribe"
  | "cancel" | "close" | "reset" | "usage"
  | "release-workspace" | "stats";

export interface ConversationAccessValidator {
  isAuthorized(access: ConversationAccess, action: ConversationAccessAction): boolean;
}
```

### 13.2 Manager 构造与容量

```ts
new ConversationManager({
  provider,             // D1 LLMProvider（生产为 DeepSeekProvider）
  credentialStore,      // D1 CredentialStore
  accessValidator,      // 宿主注入的 ConversationAccessValidator
  limits,               // Partial<LLMConversationLimits>，默认 32k 字符预算、24 条、2048 output、60s
  stream,               // 默认 true
  now,                  // 虚拟时间/确定性时间戳（测试用）
  maxConversations,     // 默认 128
  maxActiveRequests,    // 默认 8
  maxSubscriptionsPerConversation // 默认 32
});
```

`limits.maxHistoryMessages >= 2`；`maxMessageChars <= maxContextChars`；不满足时构造函数抛 `RangeError`。`ConversationManager.limits` 返回生效的限额。

### 13.3 方法和返回值

| 方法 | 说明 |
| --- | --- |
| `createConversation(access, { role, title?, trustedContext? }): ConversationSnapshot` | 新建，初始 status `idle`，seq/epoch 0。 |
| `getConversation(access, conversationId): ConversationSnapshot` | 读当前快照；closed 仍可读；被 release 后不存在。 |
| `listConversations(access): readonly ConversationSummary[]` | 仅 scope + 同 employee 的会话摘要；包含 closed；不含消息内容。 |
| `sendMessage(access, conversationId, { content, context? }): ConversationSendReceipt` | 同步接受；重复/超限等同步抛错；随后通过事件回调返回 async 进度。 |
| `subscribe(access, conversationId, listener): ConversationSubscription` | 返回 `{ conversationId, cursor, snapshot, unsubscribe() }`；closed 拒订。listener 可为 async 函数；其返回 Promise 的拒绝被隔离，不 await、不改变同步派发顺序。 |
| `cancelRequest(access, conversationId, requestId): boolean` | 指定请求取消；不匹配/已终态 false。 |
| `closeConversation(access, conversationId): boolean` | 首次 true；已 closed false。 |
| `resetConversation(access, conversationId): void` | 清空消息 + epoch++；活跃请求先 cancelled(reset)。 |
| `releaseWorkspace(access): number` | 需要 workspace scope 与 release-workspace action；返回移除的会话数。 |
| `dispose(): void` | 幂等；清空全部会话/推荐订阅/账本；之后只 `getManagerStats` 可用。 |
| `getRequestUsage(access, requestId): ConversationRequestUsage \| null` | 单次请求。 |
| `getConversationUsage(access, conversationId): ConversationUsageSummary` | 单个会话。 |
| `getEmployeeUsage(access): ConversationUsageSummary` | 员工范围见 7.4。 |
| `getWorkspaceUsage(access): ConversationUsageSummary` | 需要 workspace scope。 |
| `getRunUsage(access): ConversationUsageSummary` | 需要 institute scope。 |
| `getManagerStats(access): ConversationManagerStats` | 仅计数，需要 stats action；dispose 后亦可调用。 |

`ConversationSendReceipt` 包含 `scope`、`employeeId`、`role`、`conversationId`、`requestId`、`userMessageId`、`assistantMessageId`、`contextEpoch`、`startedSeq`。

### 13.4 事件联合

`ConversationEvent` 共同的定位字段：`seq`、`at`、`scope`、`employeeId`、`role`、`conversationId`、`contextEpoch`；请求事件另带 `requestId`（`requestId?` 在 shared 基础类型上为可选，`context-reset` / `closed` 没有）。

| type | 终态? | 字段 |
| --- | --- | --- |
| `started` | 否 | `requestId`, `userMessageId`, `assistantMessageId`, `model` |
| `text-delta` | 否 | `requestId`, `delta`（仅业务回答正文，不含 reasoning） |
| `completed` | 是 | `requestId`, `messageId`, `text`, `finishReason`, `usage`, `model` |
| `cancelled` | 是 | `requestId`, `partialText`, `reason` |
| `error` | 是 | `requestId`, `error: LLMErrorInfo`, `partialText` |
| `context-reset` | 会话级 | `clearedMessageCount`；新 `contextEpoch` |
| `closed` | 会话级 | `reason: ConversationCloseReason` |

每个被接受请求只有 `completed` / `cancelled` / `error` 三个终态之一；`context-reset` / `closed` 不计入请求终态。订阅返回的 `cursor` 等于其 `snapshot.lastSeq`，后续事件 `seq > cursor`。

### 13.5 上下文输入

```ts
interface ConversationContextBlock {
  readonly source: string;
  readonly content: string;
}
interface ConversationTrustedContext {
  readonly systemConstraints?: readonly ConversationContextBlock[];
  readonly roleDefinition?: readonly ConversationContextBlock[];
}
interface ConversationTurnContext {
  readonly workspaceFacts?: readonly ConversationContextBlock[];
  readonly memoryReferences?: readonly ConversationContextBlock[];
}
interface ConversationContextAssemblyInput {
  readonly systemConstraints: readonly ConversationContextBlock[];
  readonly roleDefinition: readonly ConversationContextBlock[];
  readonly workspaceFacts: readonly ConversationContextBlock[];
  readonly memoryReferences: readonly ConversationContextBlock[];
  readonly history: readonly LLMConversationMessage[];
  readonly userInput: string;
  readonly limits: { readonly maxContextChars: number; readonly maxHistoryMessages: number };
}
```

`assembleConversationContext(input)` 在 `src/main/llm/conversationContext.ts` 中是导出的纯函数，返回 `{ messages: LLMMessage[], report: ConversationContextReport }`；所有超限只抛 `LLMError("context-limit")`，不切片。

### 13.6 使用示例（伪集成）

```ts
import { ConversationManager } from "./src/main/llm/conversationManager";
import { DeepSeekProvider } from "./src/main/llm/deepseekProvider";
import { createElectronCredentialStore } from "./src/main/llm/electronCredentialStore";
import type { ConversationAccess } from "./src/shared/llmConversation";

// validator 由可信宿主实现；页面拿不到它
const manager = new ConversationManager({
  provider: new DeepSeekProvider(),
  credentialStore: createElectronCredentialStore(app.getPath("userData")),
  accessValidator, // 例如测试的 FakeWorkspaceAccess 或正式宿主授权
  limits: { maxContextChars: 32_000, maxHistoryMessages: 24 }
});

const access: ConversationAccess = {
  scope: { kind: "workspace", workspaceId: "ws-clock" },
  employeeId: "employee-assistant-1"
};

const conversation = manager.createConversation(access, {
  role: "assistant",
  title: "挂钟任务",
  trustedContext: {
    systemConstraints: [{ source: "policy", content: "只生成文本；不得执行操作。" }],
    roleDefinition: [{ source: "role:assistant", content: "你是院长助理，负责澄清与汇总。" }]
  }
});

const subscription = manager.subscribe(access, conversation.conversationId, (event) => {
  // 按 cursor/seq 去重、忽略旧 contextEpoch；这里只作调度示例
  if (event.type === "text-delta") appendTempText(event.requestId, event.delta);
  if (event.type === "completed") finalizeMessage(event.requestId, event.text, event.usage);
  if (event.type === "error") showSafeError(event.error);
});

// 新会话尚未发送时 snapshot.status === "idle"；snapshot 可恢复当前显示
let cursor = subscription.cursor;

const receipt = manager.sendMessage(access, conversation.conversationId, {
  content: "先做一个预览。",
  context: {
    workspaceFacts: [{ source: "workspace", content: "任务：让挂钟显示本地时间。" }],
    memoryReferences: [{ source: "memory:42", content: "院长此前偏好暖色表盘。" }]
  }
});

// 事件驱动：subscription.listener 会收到 started → text-delta* → completed/cancelled/error
await waitForTerminalEvent(receipt.requestId);

// 需要重新恢复显示（例如组件重挂载 / 视图切换后）：
const fresh = manager.subscribe(access, conversation.conversationId, newListener);
cursor = fresh.cursor; // fresh.snapshot.activeRequest?.partialText 是当前进度

// 取消需显式 requestId；切换视图本身不应调用它
if (stillActive()) manager.cancelRequest(access, conversation.conversationId, receipt.requestId);
```

`FakeWorkspaceAccess`（测试替身）与正式授权接口的区别只是 validator 实现；Manager 的使用方式相同。示例里的 `waitForTerminalEvent`、`appendTempText` 等是 UI 伪代码，不在本层实现中。

## 14. 错误码补充

在 D1 错误码基础上新增：

| code | 触发 | retryable |
| --- | --- | --- |
| `access-denied` | 宿主 validator 拒绝或抛错 | false |
| `conversation-not-found` | 授权后仍找不到会话 / 不属于当前 scope+employee | false |
| `conversation-closed` | 对 closed 会话发送/重置/订阅 | false |
| `context-limit` | 可信上下文+当前输入超过 `maxContextChars`（同步、未接受） | false |
| `capacity-exceeded` | 会话数、活跃请求数或订阅数达到上限 | true |

`conversation-busy` 沿用 D1（同会话已有活跃请求）。这些错误都只带本地安全文案；`getRequestUsage` 的 `error` 也只保存 `LLMErrorInfo`。

## 15. 测试结果与验证

最终自动化验证（2026-12-26，Node 24.9.0）：

| 命令 | 结果 |
| --- | --- |
| `node src/main/llm/__tests__/run-tests.mjs` | **75 tests / 75 pass / 0 fail / 0 skipped** |
| `pnpm typecheck`（`tsc -b`） | 通过（exit 0） |
| `pnpm build`（typecheck + electron-vite build） | 通过（exit 0） |
| D1+D2 LLM 文件隔离类型检查（tsc CLI + 显式编译选项） | 通过（exit 0） |

- 原有 34 项 D1 测试全部保留并通过；其中两条旧裁剪断言改为完整 turn 语义（不是删除或弱化：同时增加了无孤立 assistant 的断言）。
- 新增 41 项 D2 测试：上下文 7 项、用量账本/Manager 用量 3 项、Manager 生命周期/隔离/恢复 19 项、生命周期/竞态 5 项、压力 1 项、abort 重入回归 5 项、异步 listener 严格模式回归 1 项。
- 覆盖：两个工作区同一员工、同工作区不同员工、同员工多会话、研究院主会话、多请求并行/取消、工作区释放、旧请求迟到、生成中 reset/close/release/dispose、事件重入/重复终态、快照恢复、上下文预算与资料越权升级、非法作用域/越权访问、usage 缺失/重复/取消、监听器异常、重复 dispose、120 轮压力测试。
- 第 2 轮补充回归：`conversationAbortReentrancy.test.ts` 验证取消触发的 abort 监听器同步 close/dispose/releaseWorkspace 时仍先收到 `cancelled` 再收到 `closed`（dispose 后所有计数为 0、用量不残留）；失败路径 abort 监听器同步 close 时先收到 `error` 再 `closed`、账本为 failed；普通 cancel 后再 close 的对照不变。`conversationListenerRejection.test.ts` 用 `--unhandled-rejections=strict` 子进程验证 async listener 抛拒绝时正常 listener 收到 `started → completed`、进程 exit 0，且异常日志不含异常详情。
- 重点回放证据：`conversationLifecycle.test.ts` 中“重点回放：同员工两工作区交错生成；取消 A 后 B 完成；A 迟到回调不污染 B/新上下文”。断言了 A/B 各自 provider 请求上下文、事件序列、快照中 A 无半截 assistant、B 完成；A 的取消 usage 为 unknown 而非 0，B 的 usage 已计入，workspace/employee/run 用量分别正确；随后才恢复 A 的旧 provider gate，确认事件/状态不再变化。
- 压力测试使用 `VirtualClock` + `VirtualScheduler` 与 FakeProvider，没有真实网络请求、真实 API Key 或真实时间等待；每轮校验 release 后 conversation/active/subscription/queue 计数归零。
- 实测竞态还包括虚拟时间同一 tick 的 `timeout` 与 `completed` 两个分支、订阅权限撤销、回调内取消/发起新请求、completed 后晚到的 provider 数据、重复 terminal。
- 老墨第 1 轮的独立复现脚本（未修改）在 `NODE_OPTIONS=--unhandled-rejections=strict` 下由 5/9 通过变为 **9/9 通过**（第 2 轮修复后复跑）。
- 开发过程中曾观察到其他并行模块（workspaces / scene 测试）引起的全仓临时类型错误；结束前再次运行 `pnpm typecheck` 与 `pnpm build` 均已通过，且 `src/main/llm/**` + `src/shared/llm*.ts` 的隔离类型检查一直通过。没有通过修改其他负责人的模块来消除本模块的错误。

### 15.1 验证边界

- 没有真实 DeepSeek 请求、真实 API Key、Electron 窗口或正式 IPC；Provider 的正确性仍由 D1 测试和官方文档覆盖。
- 并发/生命周期测试使用可控 FakeProvider 与虚拟时间；真实 Electron 主进程的 timer 调度、窗口销毁和 IPC 串行化尚未实测。
- 上下文预算按 UTF-16 code-unit 字符数近似，不是 tokenizer；没有自动重试、长期存储、向量数据库或记忆检索。
- 与 Kimi 工作区的员工/角色身份映射、与 squid-mind 的检索/授权接线尚未实现；本轮只交付契约和测试替身。
- 需集成负责人修改的公共文件见第 12.3 节。本轮没有修改它们，也没有提交 Git。
