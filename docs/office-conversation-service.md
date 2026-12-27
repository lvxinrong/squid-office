# DS-002 · Office 会话服务与 Runtime 解耦准备

> 状态：服务侧离线实现与自动化测试完成。**没有接正式 Electron IPC / preload / React / 真实 Runtime，也没有修改共享类型、凭据存储、其他模块或真实模型调用**。本轮以现有 `ConversationManager` + `FakeProvider` 为底座，提供约定的 `ChatPort`、幂等发送服务、可序列化的本地模拟传输和远端适配器。

> **第 2 轮返工（撤权修复）**：修复“保留 read、单独收回 send 后命中去重缓存仍返回旧回执或正文冲突”的授权绕过。`ConversationManager.assertSendAccess` 复用同一 validator 和会话归属检查，但不创建消息、不生成、不发事件；`OfficeConversationService.send` 在读取任何去重记录前先调用它。本地与远端 ChatPort 都新增了“发送并同号重试 → 仅撤 send → 新号/同号同文/同号异文均拒绝 → read 快照仍可用 → 恢复授权后同文同号返回原回执”的回归。

关联契约：黑板 `office-conversation-v1.md`、[D2 会话管理器](./conversation-manager.md)、[D1 Provider 说明](./llm-provider.md)。

## 1. 本轮交付与文件

新增：

- `src/main/llm/officeChatPort.ts`：`ChatPort`、`ChatTarget`、`ChatSendInput`、`OfficeChatError` / `OfficeChatErrorInfo` 及同步/异步 listener 隔离。
- `src/main/llm/officeChatUtils.ts`：可序列化深拷贝、目标/输入校验、clientMessageId 规则。
- `src/main/llm/officeConversationService.ts`：服务侧 `OfficeConversationService`、`ManagerChatPort` 与 clientMessageId 去重窗。
- `src/main/llm/officeConversationTransport.ts`：`office-chat-v1` wire 类型/校验与 `SimulatedChatTransport`。
- `src/main/llm/officeConversationRemote.ts`：`OfficeConversationServer` 与 `RemoteOfficeChatPort`。
- `src/main/llm/__tests__/officeConversationService.test.ts`（6 项）
- `src/main/llm/__tests__/officeConversationRemote.test.ts`（10 项）
- `src/main/llm/__tests__/officeConversationScripts.test.ts`（3 项）
- `src/main/llm/__tests__/officeChatTestSupport.ts`（`OfficeChatView` 测试替身与 fixture）
- `src/main/llm/__tests__/run-office-tests.mjs`（独立 DS-002 测试入口）
- 本文件。

修改（均在允许范围）：

- `src/main/llm/index.ts`：导出 DS-002 新模块。
- `src/main/llm/conversationManager.ts`：第 2 轮新增无副作用的 `assertSendAccess(access, conversationId)`，复用 `#accessFor(access, "send")` 与 `#requireConversation`；不改变既有发送、订阅、取消或生命周期行为。
- `src/main/llm/__tests__/run-tests.mjs` **未改动**；它仍运行原有 75 项 D1+D2 回归，便于保持基线对比。

没有修改 `src/shared/llm*.ts`（只读导入 D2 类型）、`credentialStore.ts`、`electronCredentialStore.ts`、`src/main/index.ts`、preload、renderer、workspace 模块、其他负责人文件或 `squid-mind` / `squid-sandbox`。

## 2. D1 / D2 依赖盘点与未来迁移归属

| 模块/依赖 | Electron / safeStorage | 生命周期与状态 | 身份/授权 | 用量 | 未来归属 |
| --- | --- | --- | --- | --- | --- |
| `src/shared/llm*.ts` | 无 | 纯 DTO | `ConversationAccess` 只是数据 | `LLMUsage` DTO | 留在 shared 边界，继续只读 |
| `src/main/llm/deepseekProvider.ts` | 无（Node 原生 `fetch`） | 每次调用创建 scope，超时/abort 由自身 finally 清理 | 无（`apiKey` 由调用方给） | 归一化 `LLMUsage` | Runtime 托管；保持 Provider 适配器 |
| `credentialStore.ts` | 无（Node fs） | 主进程本地密文文件 | 无 | 无 | Runtime 凭据/秘密服务 |
| `electronCredentialStore.ts` | **唯一直接依赖 Electron `safeStorage` 的文件** | 主进程调用 | 无 | 无 | 保持宿主秘密服务适配器，绝不进入 ChatPort/渲染层 |
| `conversationService.ts`（D1，旧） | 无 | 内存 role-keyed 单租户 | role 作为 key，无 employee/workspace | 只有事件上的 usage 字段 | 旧接口兼容；最终迁移完成后退役 |
| `conversationManager.ts`（D2） | 无 | 内存记录；调用方注入 manager 生命周期；`dispose` 清理 | 注入 `ConversationAccessValidator`，每操作授权；employeeId 与 role 分离 | 进程内 `ConversationUsageLedger` | 迁到 Runtime 服务进程；由 Runtime 拥有单例生命周期 |
| `conversationContext.ts`、`conversationUtils.ts` | 无 | 纯函数/工具 | 无 | 无 | Runtime/服务侧继续复用 |
| `usageLedger.ts` | 无 | 内存，随 manager 生命周期；不持久化 | 由 manager 查询入口做权限控制 | D2 汇总 | Runtime 权威账本或正式统计服务（未来持久化） |
| `officeConversationService.ts`（本轮） | 无 | 内存去重窗，随 service 实例；不拥有 manager | 委托 manager 的 validator/归属检查；**send 的 epoch 查询要求 read，发送要求 send** | 不新增账本，读 manager ledger | 放在 Runtime 旁的服务宿主；连接存活时共享 |
| `officeConversationTransport.ts`（本轮） | 无 | 每条模拟连接队列；仅测试替身 | 不鉴权（只在 ChatPort/server 层做） | 无 | 将来由真实传输替换；不属于生产依赖 |
| `officeConversationRemote.ts`（本轮） | 无 | 每连接订阅表；断开只清该连接的订阅；不拥有 manager | 依赖 manager validator；连接只是传输 | 读 manager ledger（仅测试直接查询） | 概念上迁为 main ↔ Runtime 的远端适配器 |
| D1/D2 tests 与 fakes | 无 | 仅测试 | `FakeWorkspaceAccess` 替身 | 测试断言 | tests/ 保留 |

结论：`ConversationManager` 及本轮新增的 ChatPort/服务/适配器层没有任何 Electron 或 `safeStorage` 直接依赖；唯一的 Electron 接触点是已存在的 `electronCredentialStore.ts`。将来把 manager、凭据和 provider 移到 Runtime 服务进程时，Electron main 可只保留窗口/生命周期接线与 ChatPort 传输。

## 3. 架构与调用链

```mermaid
flowchart LR
    View["视图侧（同一 ChatPort 形状；Kimi 用同形替身）"] --> Port["ChatPort"]
    Port --> Local["ManagerChatPort（本地同进程）"]
    Port --> Remote["RemoteOfficeChatPort（远端适配器）"]
    Remote <-->|"office-chat-v1 结构化消息\nstructuredClone 拷贝"| Transport["SimulatedChatTransport"]
    Transport <--> Server["OfficeConversationServer\n每连接订阅表"]
    Server --> Service["OfficeConversationService\nclientMessageId 去重"]
    Local --> Service
    Service --> Manager["ConversationManager（D2）"]
    Manager --> Validator["ConversationAccessValidator（宿主）"]
    Manager --> Credential["CredentialStore（D1）"]
    Credential --> Provider["LLMProvider（D1）"]
    Provider --> Fake["FakeProvider（测试）\n/ 未来真实服务"]
    Manager --> Ledger["ConversationUsageLedger"]
```

- `OfficeConversationService` 是服务侧语义层：包装 `ConversationManager`，增加 clientMessageId 幂等；不复制 Provider、上下文裁剪或授权逻辑。
- `ManagerChatPort` 是仅内存的 ChatPort；`onDisconnect` 永不发生。
- `RemoteOfficeChatPort` 通过模拟传输调用 `OfficeConversationServer`，每个连接自己的订阅表；连接断开不销毁 manager 的会话或取消请求。
- 同一 manager/service 可以有多个 `SimulatedChatTransport`/server connection，manager 的生命周期独立于其中任意一条连接。

## 4. ChatPort 与调用语义

契约类型（本仓库实现使用别名 `ChatTarget`，字段与约定 `Target` 相同）：

```ts
type ChatTarget = ConversationAccess & { readonly conversationId: string };
interface ChatPort {
  snapshot(target: ChatTarget): Promise<ConversationSnapshot>;
  subscribe(target: ChatTarget,
            onEvent: (event: ConversationEvent) => unknown,
            onDisconnect: () => unknown): Promise<() => void>;
  send(target: ChatTarget,
       input: { clientMessageId: string; content: string }): Promise<ConversationSendReceipt>;
  cancel(target: ChatTarget, requestId: string): Promise<void>;
}
```

- `snapshot`：读取当前快照。目标只是定位信息；仍然由 manager 的注入 validator 校验 `(scope, employeeId, conversationId)`。
- `subscribe`：先注册；返回的 `unsubscribe` 幂等，只释放该 manager 订阅。释放订阅**不**关闭、重置或取消会话。事件可由 `onEvent` 收到；若监听器异步返回 rejected Promise，适配层隔离该拒绝（不 await、不改变同步顺序）。
- `onDisconnect`：远端连接断开时，对每个当时活跃的订阅恰好调用一次；已经 unsubscribe 的订阅不调用。断开后旧回调函数为空操作，新订阅才重新收事件；不自动重订阅。
- `send`：携带客户端生成的 `clientMessageId`。服务端首次接受时返回 `ConversationSendReceipt`；同一 target/当前上下文内以相同 `clientMessageId` 重试返回同一 receipt，不重新生成。**每次 send 在读取去重记录前都先经过 manager 的 `assertSendAccess`**，所以仅撤 `send`（即使 read 仍在）时，新号、同号同文、同号异文都只得到 `access-denied`，不会泄露旧回执或正文冲突。
- `cancel`：参数是该次生成的 **`requestId`**，不是 `clientMessageId`（`requestId` 来自 receipt、`started`、快照 `activeRequest` 或 `message.requestId`）。对应请求不再活跃时也 resolve（幂等）；授权/归属失败才 reject。
- `send` 的回执可能晚于 `started`/`text-delta` 到达；调用方不能把“还没收到 receipt”当作“没有发生”。聊天界面的最终依据是事件和快照。

`OfficeConversationService.send` 先由 manager 校验 `send` 授权与会话归属，再读取快照确认 `contextEpoch`，因此在这个最小实现中 `send` 需要 manager 的 `send` 与 `read` 两项授权；`snapshot` 需要 `read`；`subscribe` 需要 `subscribe`；`cancel` 需要 `cancel`。撤销后用同一 validator 立即生效。授权失败发生在去重缓存读取之前，恢复授权后原 `clientMessageId` 的重试仍按正常幂等路径返回原 receipt。

## 5. Structured wire protocol 与模拟传输

`office-chat-v1` 的所有消息都是可 `structuredClone` 的纯数据，不含 key、异常堆栈或可变类实例：

```ts
type OfficeChatWireRequest =
  | { protocol; kind: "chat-request"; rpcId; operation: "snapshot"; target }
  | { protocol; kind: "chat-request"; rpcId; operation: "subscribe"; target }
  | { protocol; kind: "chat-request"; rpcId; operation: "send"; target; input }
  | { protocol; kind: "chat-request"; rpcId; operation: "cancel"; target; requestId }
  | { protocol; kind: "chat-request"; rpcId; operation: "unsubscribe"; subscriptionId };

type OfficeChatWireResponse =
  | { protocol; kind: "chat-response"; rpcId; ok: true; result: ConversationSnapshot | ConversationSendReceipt | null }
  | { protocol; kind: "chat-response"; rpcId; ok: false; error: OfficeChatErrorInfo };

type OfficeChatWireEventMessage =
  { protocol; kind: "chat-event"; subscriptionId: string; event: ConversationEvent };
```

`SimulatedChatTransport`（纯本地测试替身）：

- 默认 `autoFlush: true`；`autoFlush: false` 时，测试通过 `flush()` / `flushNext(direction)` 控制延迟与交错。
- 控制方法：`dropNext(direction)`（丢失一次回执/请求）、`duplicateNext(direction)`（重复投递）、`disconnect()`、`reconnect()`；`pendingClientToServerCount` / `pendingServerToClientCount` 可观察队列。
- 每个方向入队和投递时均 `structuredClone`：发送方修改对象不影响对端；对端修改接收到的对象也不影响 manager/服务器。测试断言远端快照不是 manager 的同一对象，修改远端快照不改变 manager 的会话。
- 断开时清空未投递队列并向两侧注册的断开监听者派发通知；`reconnect()` 重新打开端点但不重放旧队列/旧订阅。

服务端 `OfficeConversationServer`：

- 每条 transport 一个连接会话（自己的 manager 订阅表 + 已处理 subscribe rpcId 集合）。
- 请求按 `rpcId` 关联响应；`rpcId` 是传输层调用号，和 D2 `requestId` 不同。
- 重复投递的同一 `subscribe` rpcId 只创建一次 manager 订阅（即使第一次已 unsubscribe，也不重新创建）；重复 `send` 走服务端 clientMessageId 幂等。
- 断开仅解除该连接拥有的 manager 订阅，不调用 manager 的 cancel/close/reset/release，也不清 usage ledger。
- 错误转换为 `OfficeChatErrorInfo`（安全 code/message/retryable）；不发送原始 Error message、响应正文或堆栈。

`RemoteOfficeChatPort`：

- 为每个调用生成新的 `rpcId`；重复响应（同一 rpcId）在 pending 已清除后被忽略。
- 路由 `chat-event` 到对应订阅；旧/未知 subscriptionId 的消息忽略。
- 断开时：所有挂起的 `send` 拒绝为 `outcome-unknown`；其他挂起调用拒绝为 `connection-lost`；所有活跃订阅回调一次 `onDisconnect` 并本地清空。
- 不自动重试、不自动重订阅；重连后由视图调用 `subscribe` + `snapshot` 并用自己的 `clientMessageId` 重试未决发送。
- 服务端/适配器都只处理结构化数据，不共享可变对象。

## 6. 请求号、客户端消息号、去重期限与未知结果

| 标识 | 谁生成 | 何时变化 | 用途 |
| --- | --- | --- | --- |
| `clientMessageId` | 视图/客户端，同一次用户发送保持不变 | 重试必须复用；不同次发送必须不同 | 发送幂等键，仅在当前 target/context 内有效 |
| `requestId` | manager 每次接受的模型请求生成 | 每个成功被接受的请求唯一 | 订阅事件、快照 activeRequest、取消、usage 查询 |
| `rpcId` | 远端适配器每次传输调用生成 | 每次调用/重试新的 | 请求-响应关联与重复响应忽略 |
| `subscriptionId` | 等于 subscribe 请求的 rpcId | 每次 subscribe 新 | 远端事件路由 |
| `messageId` | manager/消息记录 | 每条 user/assistant 消息唯一 | 快照/完成事件中的消息身份 |

`OfficeConversationService` 保存关联：对于 `(conversationId, 当前 contextEpoch, clientMessageId)`：

- 首次接受时，记录 `content` 和 `ConversationSendReceipt`；receipt 中带 `requestId`、`userMessageId`、`assistantMessageId`、`contextEpoch`、`startedSeq`。
- 同号同正文：在本次调用仍通过 `send` 授权与会话归属校验后，返回相同 receipt（相同 `requestId`），不会再调用 manager.sendMessage/provider，不会多一条 user/assistant 消息，不会多一笔 ledger。
- 同号不同正文：同样先通过 `send` 授权与归属校验，之后抛 `OfficeChatError("client-message-conflict")`；不改变会话。仅撤 `send` 时不得返回这个冲突，而是 `access-denied`。
- 同号但位于**另一个 target/对话**或**另一个 contextEpoch**（reset 后）：是独立的键；不跨目标/上下文冲突。reset 后旧 epoch 记录被清空，同号在新区上下文中视为新发送。调用方重试未决发送前应先同步 snapshot；如需跨 reset 保持语义，调用方应使用新的 clientMessageId 或保持同一上下文。
- **去重期限**：只有当前 `OfficeConversationService` 实例的内存；每个会话保留最近 `clientMessageDedupeLimit`（默认 256；被重试命中的 ID 会 touch 到最新）个已接受发送。被逐出后同号按新发送处理。reset 改变 epoch 时清空旧记录；`service.dispose()` 清空全部；`releaseWorkspace`/`close` 不会通知 service，记录仍可能保留到 service dispose（但同一 conversationId 不会复用）。**没有任何磁盘/跨进程记录，不承诺宿主进程重启后的去重，也没有时间 TTL。**
- **回执丢失**：若请求已到达服务端但响应丢失，源 `send` 的 Promise 不会成功；远端适配器在断开时以 `outcome-unknown` 拒绝该次 `send`。此错误不表示请求失败或已被取消：manager 里的请求可能仍在生成或已完成；先 reconnect + snapshot（或重试同号）查证。用同一 clientMessageId 重试时，若原请求已接受，service 直接返回原 receipt，不产生第二次 provider 调用或第二笔 ledger；若尚未接受，重试会正常接受一次。**不要自动换新 clientMessageId 重发**。
- `usage` 只在 manager 请求终态入 ledger；进行中/取消/失败没有已知 usage 时保持 `null`（`request-not-completed`），不伪造 0。被取消/失败请求也计入请求数，不会被当成免费。
- `cancel(target, requestId)` 只影响最终请求；`clientMessageId` 不参与取消。取消已结束请求或未知 requestId 是幂等成功，仍受访问授权约束。

## 7. 断线、重连与快照/事件衔接

视图/测试替身应遵循（`OfficeChatView` 即此规则的测试实现）：

1. **先 subscribe 并缓存事件，再 snapshot**：`subscribe` 返回后可能立即有事件；在 snapshot 获得之前把事件放入 buffer。
2. 收到 snapshot 后设置 `cursor = snapshot.lastSeq`、`contextEpoch = snapshot.contextEpoch` 和 messages/activeRequest 的初始显示；只把 buffer 中 `seq > lastSeq` 的连续增量按 seq 顺序补上，丢弃 `seq ≤ lastSeq` 的重复/已覆盖事件。
3. 之后事件：`seq ≤ cursor` 忽略；`seq` 不是 `cursor + 1` → 缺号，重新获取 snapshot（必要时重新 subscribe）；`contextEpoch` 落后 → 拒收旧片段；`contextEpoch` 前进但未见连续 `context-reset` → 重新同步。
4. `context-reset` 连续到达时清空本地 messages/partial 并切换 epoch；旧 epoch 的迟到 delta/complete 被拒收。
5. 断线：等待 `onDisconnect`，不要继续等旧订阅事件；不要假定请求被取消。重连后重新 subscribe + snapshot，再应用连续增量。
6. 取消旧订阅/旧快照：每次重新同步使用新的 generation/绑定；旧 Promise 结果与旧订阅回调不得写入新视图（适配器已丢弃旧 subscriptionId 的事件）。
7. `completed.text` 是最终文本，应替换临时增量文本；每个 request 的终态只显示一次。事件可以先于 send receipt 到达；不要用 receipt 解析文本。
8. 取消、重置、旧片段迟到：reset 后 contextEpoch 改变，manager 丢弃旧请求；B 等其他会话不受影响。

本轮共用剧本测试（`officeConversationScripts.test.ts`）：

- 同事 A/B 两个实验室各一条会话；A 流出“窗外有”时切到 B，B 完成“在下雨”；A 断线再重连，snapshot 的 activeRequest.partialText 为“窗外有”；重放最后一条旧增量“有”被 seq 规则丢弃，随后 A 完成“窗外有竹林”。两侧 provider 请求各只含自己的资料；provider 只被调用 2 次；最终 messages 与 usage 各一条完整回答。
- 对照组：A 取消、reset（contextEpoch 0→1）、旧 provider gate 迟到，B 仍完成。旧半截/旧片段不进 A 的新上下文，A 旧取消用量保留未知记录，A 新请求与 B 成功各自计量。

## 8. 错误模型与异常隔离

`OfficeChatError extends Error` 只带安全字段：`code`、本地中文 `message`、`retryable`（以及可选 HTTP 元数据）。`OfficeChatErrorInfo` 是可序列化 DTO。

新增语义（与既有 `LLMErrorCode` 合并为 `OfficeChatErrorCode`）：

| code | 发生位置 | retryable |
| --- | --- | --- |
| `client-message-conflict` | 同号不同正文 | false |
| `invalid-client-message-id` | 空/空白/超过 256 字符等 | false |
| `connection-lost` | 连接断开导致非 send 调用未决；或断开时新调用 | true |
| `outcome-unknown` | send 已发出但回执丢失/连接断，结果未知 | false（先查证） |
| `protocol-error` | 收到不可识别/非法 wire 数据 | false |

既有 manager/provider 错误（`access-denied`、`conversation-not-found`、`conversation-busy`、`conversation-closed`、`context-limit`、`capacity-exceeded`、`invalid-request`、`timeout`、`provider` 等）转到 `OfficeChatError` 时保留 code/message/retryable 与 HTTP 状态，从不带原始响应体。未知异常统一为 `unknown-error` 安全文案。

监听器隔离：

- 本地 manager 订阅继续沿用 D2 的 `observeListenerResult`。
- `RemoteOfficeChatPort` 调用 `onEvent` / `onDisconnect` 时使用 `invokeChatCallback`：同步 throw 捕获；thenable 返回附加 rejection handler 而不 await；只记录 `error.name`（或 `"unknown"`），不记录异常 message、事件正文或堆栈。一个订阅者抛错不影响其他订阅者、服务器或传输队列。
- 异步 listener 测试在严格 unhandled-rejections 语义下通过。

## 9. 迁移顺序与回退点

1. **本轮（完成）**：定义 ChatPort 与 wire DTO、在旧 D2 类型之上提供 `OfficeConversationService`、本地 `ManagerChatPort`、模拟传输/服务端/远端适配器、共用剧本和回归测试。不替换任何正式接线。回退：删除新增文件和 `index.ts` 的导出即可回到 D2；原 75 项测试不受影响。
2. **引入 host 适配层**：将来把 `OfficeConversationService` 的宿主机接线（创建 manager、validator、凭据服务、生命周期）放入正式主进程/服务入口，对外只暴露 ChatPort；先用本地 `ManagerChatPort` 或现有调用，确认迁移。回退：直接切回 `ConversationManager` / D2 原接口；会话是内存态，无需数据回滚。
3. **替换传输**：以真实 main ↔ Runtime 的传输实现 ChatPort 的 RPC/事件协议；`SimulatedChatTransport` 只留测试。回退开关：保留本地 ManagerChatPort 开关（同一视图契约），不需要改 UI 数据模型。
4. **把 manager/账本/去重窗移入 Runtime**：Runtime 拥有会话状态、usage ledger、授权 validator；Electron main 与渲染层只保留 ChatPort 转录。回退：在切流前保留同进程 manager，切流采用 feature flag；状态均为内存，不做破坏性 schema 迁移。
5. **把凭据和 Provider 调用移入 Runtime 的秘密/模型服务**：`electronCredentialStore` 只作为宿主实现，ChatPort 从不接触密钥。回退：使用现有主进程 safeStorage+provider 适配器。
6. **退役 D1 `ConversationService` 及旧单租户入口**：确认无调用方和回归后移除；回退：在弃用周期内保留旧文件不动（它目前就是兼容层）。

回退原则：本轮未改既有共享类型、存储文件或正式启动路径；每个阶段都以 ChatPort 作为可替换接缝，manager 状态无需持久化迁移。

## 10. 与未来 Runtime / IPC / React 的接口边界

- **唯一可信来源**：宿主/运行时实现 `ConversationAccessValidator`，按真实调用者身份做每个 action 的授权。渲染层不能提交自己的 `ConversationAccess`、角色、system prompt 或凭据；host 自己构造 `ChatTarget` 并传入。
- **未来 IPC**：可把 ChatPort 四个方法映射为 invoke 通道（例如 `office:chat:snapshot`、`office:chat:subscribe`、`office:chat:send`、`office:chat:cancel`），事件通过 host→renderer 的 `office:chat:event` 推送；具体通道名本轮未实现。`subscribe` 返回 unsubscribe 句柄；窗口关闭/刷新由主进程释放该连接的订阅映射，不调用 manager.dispose。
- **React/视图侧**：只消费 ChatPort 返回的 `ConversationSnapshot` 与 `ConversationEvent`（以及安全错误）；沿用第 7 节算法实现 subscribe→snapshot buffer、cursor/seq、epoch、断线重连和 completed 替换。Kimi 的独立 preview 替身只需同形实现四个方法与这些语义，不需要改 D2 类型。
- **来源、任务回执等只读展示资料**：本轮没有把它们加入 ChatPort/wire/模型上下文；它们应由 UI/宿主按 target 与 message 关联为独立只读数据。模型正文、记忆和资料没有授权效力，不能成为审批、派工、执行或升级依据。
- **用量**：ChatPort 的最小接口不提供历史 usage 查询；Host/Runtime 可用 D2 的 `getRequestUsage` / `getConversationUsage` / `getEmployeeUsage` / `getWorkspaceUsage` / `getRunUsage` 对外提供只读统计。`completed.usage` 仍只在本轮 chat event 中给出。未来若把 ledger 移入 Runtime，查询也归 Runtime。
- **租户**：`scope` 是 workspace 或 institute；不提供缺少 workspaceId 的隐式全局。`employeeId` 身份与 `role` 标签分离；employee 注册表/角色配置由宿主或未来 squid-mind 提供。
- **模型文本无工具权限**：本层没有 tools、命令执行、文件写、授权、审批或升级入口；UI 不得把模型回答解析为动作。

## 11. 自动化验证与证据

| 命令 | 结果 |
| --- | --- |
| `NODE_OPTIONS=--unhandled-rejections=strict node src/main/llm/__tests__/run-tests.mjs` | 原 75 项 D1+D2 全部通过 |
| `NODE_OPTIONS=--unhandled-rejections=strict node src/main/llm/__tests__/run-office-tests.mjs` | 19 项 DS-002 新增测试全部通过 |
| `NODE_OPTIONS=--unhandled-rejections=strict node --test <老墨 DS-001-r1 独立脚本>` | 9/9 通过 |
| 老墨 DS-002 review-v1 撤权独立脚本（未改） | 1/1 通过；三种发送均为 `access-denied`，provider 1 次、账本 1 条 |
| 本模块 scoped `tsc --ignoreConfig --noEmit ... src/main/llm/office*.ts ...` | exit 0 |
| `pnpm typecheck`（`tsc -b`，最终当前工作树） | 通过（exit 0） |
| `pnpm build`（typecheck + electron-vite build，最终当前工作树） | 通过（exit 0） |
| 独立临时副本（仅排除未接线的 `conversation-preview/**`；其余基线相同） | `pnpm typecheck`、`pnpm build` 均 exit 0 |

开发期间其他负责人尚未完成的 `src/renderer/src/conversation-preview/*` 曾让全仓 `pnpm typecheck` 暂时 exit 2；在其负责人更新该目录后，结束前复跑 `pnpm typecheck` 与 `pnpm build` 均通过。该目录不是本单改动，未计入本单文件清单。

DS-002 新测试文件：

- `officeConversationService.test.ts`（6）：本地 ManagerChatPort 四方法、订阅释放、同号同正文幂等、同号不同正文冲突、reset 后新 epoch、去重窗、非法 clientMessageId、越权/撤权；第 2 轮新增仅撤 send 后的三态拒绝、read 快照仍可用与恢复授权后的原回执重试。
- `officeConversationRemote.test.ts`（10）：延迟/结构化深拷贝、重复订阅与释放、重复 subscribe/send 投递不重复生成、断线重连与 onDisconnect、多连接独立、撤权、回执丢失后同号重试、异步 listener 严格拒绝隔离；第 2 轮新增经远端端口执行的同一套仅撤 send 回归。
- `officeConversationScripts.test.ts`（3）：共用 A/B 交错剧本与断线重连、快照-事件交错、取消/reset/迟到对照。
- `run-office-tests.mjs` 单独编译执行新测试；原 `run-tests.mjs` 仍只列原 75 项测试文件。

## 12. 未测边界与已知限制

- 无真实 Runtime、正式 IPC、preload、React、Electron 窗口、真实网络、真实 DeepSeek API 或真实 safeStorage 联调；本层只用 FakeProvider 与本地 `SimulatedChatTransport`。
- 去重只在当前 service 进程内、当前会话、当前 contextEpoch 的最近 N 次已接受发送；**不承诺宿主进程重启后的去重**，无时间 TTL、无磁盘；`clientMessageDedupeLimit` 外的旧号会重新发送。
- 客户端适配器没有自动请求超时：若只是响应被静默丢弃但连接未断开，Promise 会悬挂；本轮测试用断线使未决操作拒绝（`outcome-unknown`）。真实传输应提供超时/心跳，届时需要把超时同样映射为“结果未知”而不是失败。
- 模拟传输的 `structuredClone` 只是进程内序列化语义，不代表真实 IPC/网络的大小限制、编码、背压或安全通道；没有消息大小上限和速率限制。
- 单连接 disconnect 只清该连接订阅；没有跨窗口广播、连接认证、真实用户会话或网络恢复；多个真实进程、connection identity 与授权仍需在未来 Runtime/IPC 阶段验证。
- 没有持久化会话、跨重启快照、长期记忆、进程级任务调度；D2 的 120 轮压力测试和本轮离线测试不能替代真实 Runtime 的故障恢复。
- 其他模块在本轮开始时的未提交修改（workspaces、renderer、scene、docs 等）不属于本实现；基线差异见黑板报告。共享类型保持未修改。
