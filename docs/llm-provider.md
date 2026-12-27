# V0.0-D1 LLM Provider 基础层

> 状态：基础层已实现并通过 Node 测试；**Electron IPC、preload 和 React 对话面板尚未接入**，本轮没有修改现有 UI、主进程启动、preload 或 `squid-sandbox`。官方文档核对日期：2026-12-26。
>
> **D2 后续**：V0.0-D2 的 `ConversationManager`、显式作用域隔离、可恢复快照（seq）、完整 turn 上下文预算与使用量账本见 [conversation-manager.md](./conversation-manager.md)。D1 的 `LLMStreamEvent` / `ConversationService` 保留为单租户兼容接口；多工作区、员工身份与多会话接入请使用 D2。当前总测试 75 项（D1 34 项 + D2 41 项）。

## 0. 范围与文件

| 文件 | 责任 |
| --- | --- |
| `src/shared/llm.ts` | 跨进程安全的纯数据类型：消息、usage、限额、会话快照、流式事件、错误信息和凭据状态。**不包含 API Key 或 `reasoning_content`。** |
| `src/main/llm/provider.ts` | 主进程内 `LLMProvider` 接口、provider 请求/事件类型。 |
| `src/main/llm/deepseekProvider.ts` | 唯一的真实 provider：DeepSeek 官方 API、SSE 解码、usage/finish_reason 归一化、超时与错误映射。 |
| `src/main/llm/conversationService.ts` | 内存中的多角色会话、上下文裁剪、请求生命周期、取消与事件分发。 |
| `src/main/llm/credentialStore.ts` | 只写密文的文件凭据存储；依赖注入的加密适配器；支持保存/替换/删除/判断/校验。 |
| `src/main/llm/electronCredentialStore.ts` | 把 Electron `safeStorage` 接到凭据存储的主进程适配器。 |
| `src/main/llm/errors.ts` | `LLMError`、固定中文错误文案、HTTP 状态分类、Retry-After 解析。 |
| `src/main/llm/index.ts` | 主进程 LLM 模块 barrel export。 |
| `src/main/llm/__tests__/` | 34 个 D1 `node:test` 测试（D2 后总计 75 项，见 D2 文档）、FakeProvider/内存凭据存储、无依赖测试运行器。 |
| `docs/llm-provider.md` | 本文档。 |

没有修改 `src/main/index.ts`、`src/preload/index.ts`、`src/renderer/**`、`src/shared/index.ts`、`src/shared/bridge.ts`、`package.json` 或 `squid-sandbox`。`src/shared/llm.ts` 是新增的共享类型文件，目前需直接导入；是否从 `src/shared/index.ts` 重导出留给集成负责人决定。

D2 新增了 `src/shared/llmConversation.ts`、`conversationManager.ts`、`conversationContext.ts`、`conversationUtils.ts`、`usageLedger.ts` 及对应测试；D1 的 `conversationService.ts` 只改了上下文裁剪并复用完整 turn helper，`errors.ts` / `index.ts` 只做增量扩展。

### 官方契约核对

- Base URL 固定为 `https://api.deepseek.com`。对话接口是 `POST /chat/completions`；API Key 验证使用 `GET /models`。
- 当前官方模型为 `deepseek-flash` 与 `deepseek-v4-pro`，默认使用 **`deepseek-flash`**。旧名称不在代码的模型枚举中。
- 参考：[DeepSeek API 文档](https://api-docs.deepseek.com/zh-cn/)、[Chat Completion](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion)、[模型列表](https://api-docs.deepseek.com/zh-cn/api/list-models)、[错误码](https://api-docs.deepseek.com/zh-cn/quick_start/error_codes)、[限流](https://api-docs.deepseek.com/zh-cn/quick_start/rate_limit)、[思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode)、[模型与价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)。
- 认证只在 `Authorization: Bearer <API_KEY>` 请求头中携带；没有自定义 Base URL、没有其他厂商、没有 OAuth。
- 本版本的 provider 显式发送 `thinking: {"type":"disabled"}`（提供 `thinking: "enabled"` 配置项供以后使用）。无论服务端是否仍返回 `reasoning_content`，都只读取 `content` 作为回答文本；`reasoning_content` 不会进入 delta、completed 事件、usage 之外的任何字段、会话快照或后续上下文。
- 流式请求带 `stream: true` 和 `stream_options: {include_usage: true}`。没有发送 `tools`，也没有实现工具调用；若服务端返回 `tool_calls` finish reason，会转换为 `invalid-response`。
- 本轮没有发起任何真实 DeepSeek 请求，也没有使用真实 API Key；真实网络可用性属于第 8 节的未验证项。

## 1. 模块架构与调用链

```text
（未来）Renderer ConversationPanel
    │  narrow preload API / ipcRenderer.invoke
    ▼
（未来）main ipcMain handler
    ▼
ConversationService.sendMessage({ role, content })
    ├─ 同步校验：角色 / 非空 / 长度 / 同角色是否忙碌
    ├─ 追加 user 消息到内存快照；把 activeRequestId 设为 requestId
    ├─ 发出 started 事件（同步）
    └─ 异步请求：
         CredentialStore.withApiKey(apiKey => ...)
             └─ LLMProvider.chat(request, { apiKey })
                    └─ DeepSeekProvider.chat
                         POST https://api.deepseek.com/chat/completions
                         SSE → text-delta* → completed
         ConversationService 只把成功的 completed.text 追加为 assistant 消息
         → 分发 text-delta / completed / cancelled / error 事件
```

校验密钥时走另一条链：

```text
ConversationService.validateCredential()
    → CredentialStore.validate(apiKey => DeepSeekProvider.validateApiKey(apiKey))
    → GET https://api.deepseek.com/models
```

- `CredentialStore` 由主进程创建并注入；provider 只拿到一次调用期间的明文密钥，不保存它。
- `DeepSeekProvider` 是唯一实现 `LLMProvider` 的生产类；测试使用同一接口的 `FakeProvider`，不访问网络。
- 服务层没有任何文件写入、命令执行、任务派发、权限审批或应用升级入口。模型输出只能是文本事件；后续 UI 不应把模型文本解析为指令执行。
- 所有状态均在内存中（`Map`），没有数据库、长期记忆或磁盘会话存储。凭证是唯一持久化的数据。

## 2. 公开 TypeScript 接口

### 2.1 跨进程安全类型：`src/shared/llm.ts`

| 名称 | 说明 |
| --- | --- |
| `LLMConversationRole` | `EmployeeId`（`assistant` / `researcher` / `reviewer`）。V0.0-D1 的产品接入只允许把 `assistant` 接到真实服务；其他角色继续使用现有模拟。 |
| `LLMMessageRole` | `"system" \| "user" \| "assistant"` |
| `LLMMessage` | `{ readonly role: LLMMessageRole; readonly content: string }` |
| `LLMFinishReason` | `"stop" \| "length" \| "content-filter" \| "tool-calls" \| "insufficient-system-resource" \| "aborted" \| "unknown"` |
| `LLMUsage` | `promptTokens`、`completionTokens`、`totalTokens`，以及可选的 `promptCacheHitTokens`、`promptCacheMissTokens`、`reasoningTokens` |
| `LLMErrorCode` | 见第 6 节 |
| `LLMErrorInfo` | `{ code, message, retryable, httpStatus?, retryAfterMs? }`；message 是本地中文安全文案。 |
| `LLMCredentialStatus` | `{ configured: boolean; encryptionAvailable: boolean }` |
| `LLMCredentialValidation` | `{ ok: true } \| { ok: false; error: LLMErrorInfo }` |
| `LLMConversationLimits` | `maxMessageChars`、`maxHistoryMessages`、`maxContextChars`、`maxOutputTokens`、`timeoutMs` |
| `LLMConversationMessage` | `{ id, requestId, role: "user" \| "assistant", content, createdAt }` |
| `LLMConversationSnapshot` | `{ conversationId, role, messages, activeRequestId }` |
| `LLMSendMessageInput` | `{ role, content }` |
| `LLMSendReceipt` | `{ conversationId, requestId, userMessageId }` |
| `LLMStreamEvent` | 第 3 节的事件联合类型。 |

D2 的跨进程安全类型另见 `src/shared/llmConversation.ts`：`ConversationScope`、`ConversationAccess`、`ConversationSnapshot`、`ConversationEvent`、`ConversationUsageSummary` 等；不要让渲染层直接构造授权对象。

`DEFAULT_LLM_LIMITS`：

| 限制 | 默认值 | 含义 |
| --- | ---: | --- |
| `maxMessageChars` | 8,000 | 单条用户消息字符上限（trim 后） |
| `maxHistoryMessages` | 24 | 快照/上下文保留的最近消息条数（不含 system） |
| `maxContextChars` | 32,000 | 发送给模型的对话消息字符预算（不含 system prompt） |
| `maxOutputTokens` | 2,048 | 映射为 API `max_tokens` |
| `timeoutMs` | 60,000 | 单次请求总超时（含流式读取） |

限制均可在 `ConversationService` 构造时覆盖；必须为正数/正整数，且 `maxMessageChars <= maxContextChars`，否则构造函数抛 `RangeError`。字符预算按 JavaScript 字符串长度近似计算，不是精确 tokenizer。

### 2.2 主进程接口：`provider.ts`

```ts
interface LLMChatRequest {
  readonly messages: readonly LLMMessage[];
  readonly stream?: boolean;       // provider 默认 true
  readonly maxTokens?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

interface LLMProvider {
  readonly id: string;
  readonly model: string;
  chat(request: LLMChatRequest, options: { apiKey: string }): AsyncIterable<LLMProviderEvent>;
  validateApiKey(apiKey: string, options?: LLMValidationOptions): Promise<void>;
}

type LLMProviderEvent =
  | { type: "text-delta"; delta: string }
  | { type: "completed"; text: string; finishReason: LLMFinishReason;
      usage: LLMUsage | null; model: string };
```

`LLMProviderEvent` 没有 reasoning 字段。失败、取消、超时由 provider 抛 `LLMError`，不会以未分类异常穿透到服务层。

### 2.3 `DeepSeekProvider`

`DeepSeekProviderOptions`：`model?: "deepseek-flash" | "deepseek-v4-pro"`（默认 `deepseek-flash`）、`maxTokens?`（默认 2048）、`timeoutMs?`（默认 60000）、`thinking?: "disabled" | "enabled"`（默认 `disabled`）、`fetch?`（仅测试注入）。没有 base URL、厂商或认证方式的配置入口。非法模型名构造时抛 `RangeError`。

- `chat(request, { apiKey })`：流式默认；`stream:false` 时只产生一个 `completed`。
- `validateApiKey(apiKey, { timeoutMs?, signal? }?)`：`GET /models`，只以 HTTP 2xx 判断 Key 被接受，不花费生成 token，也不返回模型列表。
- SSE 解码支持：UTF-8 多字节跨块、事件跨块、一包多事件、LF/CRLF/CR、`data:` 后有无空格、多行 `data` 合并、注释/心跳行（`: keep-alive`）、空行、`[DONE]`。
- `finish_reason`：`aborted` / `insufficient_system_resource` 转为 `stream-interrupted`；`tool_calls` 转为 `invalid-response`；`stop`、`length`、`content_filter`（映射为 `content-filter`）按成功完成处理；未知值归为 `unknown`。
- 非流式响应中 `usage` 缺失或畸形为 `null`；流式完全未收到 usage 同样为 `null`。usage 可选字段缺失不会报错。
- 只有空白文本、或正常 `[DONE]` 但无任何 `content`：归为 `empty-response`。只有 `reasoning_content` 不构成回答。
- 代码在收到部分回答后**不会静默重试**；失败即终止本次请求。`retryable` 只是给未来 UI 的提示。

### 2.4 `ConversationService`

`new ConversationService({ provider, credentialStore, systemPrompt?, limits?, stream?, now? })`

| 方法/属性 | 说明 |
| --- | --- |
| `sendMessage(input): LLMSendReceipt` | 同步校验并登记请求，随后异步推进；校验失败（空内容、超长、忙碌等）同步抛 `LLMError`。 |
| `cancel(role, requestId?): boolean` | 取消当前活跃请求；requestId 不匹配或没有活跃请求时返回 `false`。 |
| `getConversation(role): LLMConversationSnapshot` | 当前快照（消息与 `activeRequestId`）。 |
| `subscribe(listener): () => void` | 订阅流式事件；返回幂等的退订函数。 |
| `validateCredential(): Promise<LLMCredentialValidation>` | 用已保存密钥调 `provider.validateApiKey()`；不返回密钥。 |
| `dispose(): void` | 取消活跃请求、清空监听者；之后 `sendMessage` 抛 `invalid-request`。 |
| `limits` | 当前生效的 `LLMConversationLimits` 只读副本（对象只读类型）。 |

`ConversationService` 自身按角色保存独立快照；V0.0-D1 的**集成范围**仍然只有 `assistant` 接真实模型（见第 7 节），`researcher` / `reviewer` 的现有模拟代码不变。

### 2.5 `CredentialStore` 与 `LLMError`

`CredentialStore` 方法：`getStatus()`、`isConfigured()`、`saveApiKey(apiKey)`（再次调用即更换并原子替换）、`deleteApiKey()`、`withApiKey(consumer)`（仅主进程内部临时使用）、`validate(validator)`。

`FileCredentialStore` 构造参数 `{ filePath, encryption }`；`CredentialEncryption` 是与 Electron `safeStorage` 同形的三方法接口。`createElectronCredentialStore(userDataPath)` 是生产适配器。

`LLMError`（主进程类）有 `code`、`message`、`retryable`、可选 `httpStatus` / `retryAfterMs`，并用 `toInfo()` 生成可穿越 IPC 的 `LLMErrorInfo`。`LLM_ERROR_MESSAGES` 是固定的本地中文文案，不拼接上游响应。

## 3. 流式事件协议

所有事件共享：`conversationId`、`requestId`、`role`。`LLMStreamEvent` 的 `type` 联合：

| type | 何时出现 | 额外字段 |
| --- | --- | --- |
| `started` | `sendMessage` 接受请求时同步发出（在异步生成开始前） | `userMessageId`, `createdAt`, `model` |
| `text-delta` | 流式回答的正文片段，0 到多次 | `delta`（只有 `content`，绝不含 reasoning） |
| `completed` | 成功的终止事件 | `messageId`, `text`（完整最终文本）, `finishReason`, `usage`（可能 `null`）, `model` |
| `cancelled` | 用户调用 `cancel()` 后的终止事件 | `partialText`（仅展示，不写入上下文） |
| `error` | 所有失败路径的终止事件 | `error: LLMErrorInfo`, `partialText`（仅展示，不写入上下文） |

不变量与使用约定：

1. 同步校验抛错（空消息、超长、`conversation-busy`、未知角色）**不会**产生事件。
2. 一旦发出 `started`，之后恰好一个终止事件：`completed` / `cancelled` / `error`。
3. `completed` 在服务内部先追加 assistant 消息并清空 `activeRequestId`，再对外发事件；其他请求随后可立即提交。
4. `text-delta` 只在 `stream !== false` 时产生；非流式模式直接是 `started` → `completed`。
5. `completed.text` 是最终文本，UI 应以它校准流式占位消息；DeepSeek provider 的 delta 拼接应等于它。
6. `cancelled` / `error` 的 `partialText` 可以显示成“已中断”，但**不会**成为快照消息，也不会进入下一轮上下文；UI 不应把它作为完整 assistant 消息写回服务。
7. `usage` 只在 `completed` 中存在；缺失用 `null`，不伪造成 0。`reasoningTokens`（如果服务商提供）只作为统计字段，不携带推理文本。
8. 事件中不存在 API Key、原始响应体、请求头或 `reasoning_content`。`requestId` 每次请求唯一，`conversationId` 每角色固定；两者都是带前缀的随机 UUID。

D2 的 `ConversationEvent` 是另一套带 `scope`、`employeeId`、`conversationId`、`contextEpoch`、`seq` 的事件；D1 的 `LLMStreamEvent` 不填入伪造的 workspace 字段。两者不要混用。

## 4. 会话与取消生命周期

### 4.1 一次请求的顺序

1. `sendMessage` 校验 `role`、trim 后内容非空且 `<= maxMessageChars`；同角色已有活跃请求则抛 `conversation-busy`。
2. 立即把 user 消息（`id`, `requestId`, `createdAt`）追加到内存快照，将 `activeRequestId` 指向新 `requestId`，同步发 `started`，然后才异步开始生成。用户消息会**立即**留在快照中，即使之后失败或取消。
3. 异步取凭据（`CredentialStore.withApiKey`）并调用 provider。`withApiKey` 每次只把明文交给一次回调，不缓存。
4. 每个 provider `text-delta` 追加 `partialText` 并对外发 `text-delta`。
5. 只有收到合法 `completed` 才追加 assistant 消息到快照（`id = 预分配的 assistantMessageId`）、清空 `activeRequestId`、发 `completed`。如果 completed 文本为空，转为 `empty-response` 的 `error` 终止事件。
6. 失败（包括在拿到凭据前失败、中途抛错、超时、流在完成前结束）：清空活跃请求、**不**追加 assistant、发 `error`。下一轮上下文不包含半截文本。
7. `cancel(role, requestId?)`：先清空活跃请求并刷新快照，再 abort 控制器，最后发 `cancelled`（带当前 `partialText`）。因此取消后可以**立即**提交新请求；旧 provider 回调若迟到，会在事件循环的身份检查处被丢弃。
8. `dispose()`：对每个活跃请求走取消路径（发 cancelled），清空监听者，之后再 `sendMessage` 会抛 `invalid-request`。

### 4.2 上下文构造与上限

- `systemPrompt` 存在时置于首条，**不计入** `maxContextChars`，也不放进公开的 `messages` 快照。
- 快照中的 `messages` 在每次追加后按 `maxHistoryMessages` 截取最近的**完整 turn**（user + 对应 assistant）；不再出现以孤立 `assistant` 开头，也不会把轮次拆成半截。开头没有 user 的遗留 assistant 会被忽略。
- 构造请求时，从最新 turn 向旧 turn 累加字符；超过 `maxContextChars` 时停止包含更旧的 turn（不跳过最新 turn 去接更旧的内容）。当前用户消息总会被完整包含（限制校验保证 `maxMessageChars <= maxContextChars`）。
- 因此请求最多是 `system + 最近完整 turn / 字符预算内的 turn`。快照保留到条数上限内；更早消息不会进入请求。D2 Manager 的字符预算语义更广（含 system/资料）；见第 8 节。
- 失败/取消时保留 user 消息（用于 UI 显示和重试可见性）；半截 assistant 不在快照和上下文中，由事件 `partialText` 携带。下一次请求若用户重新发送，会出现两条 user 消息。
- 内存状态在应用退出后消失；本版本不实现长期记忆、数据库或跨进程持久化。需要“新会话”时由集成层重建服务或后续新增 reset API。
- 没有任何工具调用、命令、文件写、任务派发、权限审批或升级入口。

### 4.3 取消、超时和并发语义

- 每请求独立 `AbortController`，被传给 provider。`cancel` 与 timeout 都会 abort 该请求的 controller。
- 超时由 provider 的总计时器产生，错误码是 `timeout`（终止事件仍是 `error`，不是 `cancelled`）；`cancel()` 产生 `cancelled`。
- 同角色同时只有一个活跃请求；其他角色互不影响。不同 `conversationId`/`requestId` 不共享消息。
- 旧请求迟到的文本、完成或错误都会因 `activeRequestId` 身份不匹配被忽略，不会发事件，也不会修改新请求的上下文。
- `subscribe` 监听器抛错会被隔离（记录通用错误名），不会破坏请求生命周期；事件中不包含敏感数据。

## 5. 密钥存储与安全边界

### 5.1 存储实现

- `FileCredentialStore` 接收 `filePath` 和 `CredentialEncryption`，只把加密后的字节写入专用文件。
- Electron 适配器：`createElectronCredentialStore(app.getPath("userData"))` → `<userData>/credentials/deepseek-api-key.bin`。macOS 上 `safeStorage` 使用系统 Keychain 派生的保护密钥；本模块只能在主进程、`app.whenReady()` 之后使用。
- 保存：先 `safeStorage.encryptString()`，再写临时文件（权限 0600）并 rename 原子替换；目录尝试 0700；读取只解密到一次回调的局部变量，不缓存、不返回。
- 加密不可用（`isEncryptionAvailable()` 为 false 或抛错）：`saveApiKey` / `withApiKey` 都以 `credential-store-error` 失败，**没有明文 fallback**。没有文件时 `withApiKey` 返回 `not-configured`。
- 已有密文但解密/文件损坏：`credential-store-error`。删除文件不存在时 `deleteApiKey` 仍成功（幂等）。
- `getStatus()` 只返回配置存在性和加密可用性；`isConfigured()` 只查文件存在性，不解密。
- `saveApiKey` 对空、含空白、超过 512 字符的输入抛 `invalid-request`；错误文案不回显输入内容。
- 测试注入的是虚构加密器与 `mkdtemp` 临时目录；不是真实 Keychain 或真实 Electron 环境。

### 5.2 边界规则

- 明文 API Key 只允许存在于主进程内存；`CredentialStore` 没有公开的 `getApiKey()`。唯一明文出口 `withApiKey(consumer)` 仅供主进程内部 provider 调用，**绝不能**放进 preload、IPC 返回值、`src/shared/**`、渲染进程状态、localStorage、普通日志或模型上下文。
- `DeepSeekProvider` 只把密钥放进发往官方域名的 `Authorization` 请求头；请求体 `messages` 中不包含密钥。错误对象只使用本地固定文案，不附带上游响应体或请求头；`response.body` 被取消而不是读取进日志。
- `ConversationService` 不把密钥放进快照、事件或消息；密钥只作为一次 `provider.chat(..., { apiKey })` 的局部参数。没有使用环境变量或项目目录存放密钥。
- 错误文案（`LLM_ERROR_MESSAGES`）、未知异常归一化（`toLLMError`）、测试中的泄漏断言共同保证：上游响应原文、异常 message 中的敏感标记和测试密钥不能进入 `LLMErrorInfo`/事件/快照。
- `src/main/llm/**` 只在主进程导入。任何未来 IPC 只能提供“写入/删除/状态/验证”的入口，不能暴露密钥读取入口。
- 以后如果接入任务沙箱，不得把该密钥注入沙箱环境变量、prompt 或工具参数；主进程代理请求时也只携带请求文本。本轮未修改 `squid-sandbox`。
- `safeStorage` 只保护静态落盘密文；它不能阻止已取得应用进程权限的代码读取内存。不要把本层描述成端到端加密或硬件密钥。

## 6. 错误处理

### 6.1 错误码

| code | 场景 | retryable |
| --- | --- | --- |
| `not-configured` | 本地没有已保存密钥 | false |
| `invalid-api-key` | HTTP 401/403；验证时 Key 为空 | false |
| `insufficient-balance` | HTTP 402 | false |
| `invalid-request` | HTTP 400/413/422；本地内容/限制/角色校验 | false |
| `rate-limited` | HTTP 429 | true |
| `service-unavailable` | HTTP 5xx（408/504 除外） | true |
| `network-error` | fetch 连接失败、读取非流式响应体失败 | true |
| `timeout` | 本地总超时、HTTP 408/504 | true |
| `cancelled` | 用户取消 / 调用方 signal abort | false |
| `stream-parse-error` | SSE 数据 JSON 或 chunk 结构非法 | false |
| `stream-interrupted` | 未收 `[DONE]` 就 EOF；finish_reason 为 aborted / insufficient_system_resource；流读取异常 | true |
| `credential-store-error` | 加密不可用、读写失败、密文损坏 | false |
| `empty-response` | 正常终态但没有非空白文本（含只有 reasoning 的情况） | true |
| `invalid-response` | 非流式 JSON/结构非法；tool_calls 不受支持 | false |
| `conversation-busy` | 同角色已有活跃请求 | true |
| `unknown-error` | 未分类的内部异常（统一安全文案） | false |
| `access-denied` / `conversation-not-found` / `conversation-closed` / `context-limit` / `capacity-exceeded` | D2 `ConversationManager` 新增，语义见 [conversation-manager.md](./conversation-manager.md) | 除 `capacity-exceeded` 为 true 外均 false |

`retryable` 只是给未来 UI 的提示；**服务层不自动重试**。在已经收到部分回答后发生错误，不会再次调用 provider（不会静默重试），也不会把半截回答计入上下文。

### 6.2 HTTP 与异常映射

| 输入 | 归一化 |
| --- | --- |
| 400 / 413 / 422 | `invalid-request` |
| 401 / 403 | `invalid-api-key` |
| 402 | `insufficient-balance` |
| 408 / 504 | `timeout` |
| 429 | `rate-limited`，解析 `Retry-After` 为 `retryAfterMs` |
| 其他 5xx | `service-unavailable` |
| 其他 4xx | `invalid-request` |
| fetch 抛网络错误 | `network-error` |
| AbortSignal / 超时 | `cancelled` / `timeout` |
| SSE 事件 JSON 非法或 chunk 类型非法 | `stream-parse-error` |
| stream 读完未见 `[DONE]`（且已有数据） | `stream-interrupted`；完全空 body 则 `empty-response` |
| 响应体文本为空/全空白 | `empty-response` |
| 未知异常 | `unknown-error`（固定文案） |

- `LLMError.toInfo()` 只包含 `code`、`message`、`retryable`、可选 `httpStatus` / `retryAfterMs`。
- 非流式/流式的 `usage` 缺失不报错，而是 `null`；流式 usage 只在最终的 `completed` 事件中给出。
- 代码没有日志输出 API Key、请求体或上游错误文本；`#httpFailure` 会取消并丢弃响应体。测试覆盖了响应体/异常 message 中注入秘密标记的场景。

## 7. 后续接入 Electron IPC 与 React 对话面板

> 以下是集成方案，**本轮没有实现**。现有 UI、主进程入口和 preload 均保持原样。
> **D2 迁移提示**：多工作区/员工身份/多会话的接入请以 [conversation-manager.md 第 12 节](./conversation-manager.md) 的建议为准；本节是 D1 单租户接口的保留方案。

### 7.1 需要改的公共文件（尚未改）

- `src/shared/index.ts`：当前不重导出 `llm.ts`；集成时可显式重导出需要的类型（不要在 shared 放任何密钥或 Node 模块）。
- `src/shared/bridge.ts` 与新的 IPC 类型（可放 `src/shared/llm.ts` 或独立的 `src/shared/llmIpc.ts`）：新增窄的 LLM API/校验类型和通道常量。
- `src/main/index.ts`：在 `app.whenReady()` 后构造凭据存储、`DeepSeekProvider`、`ConversationService`，注册 `ipcMain.handle` 与事件转发；在窗口关闭/应用退出时 `dispose()`、移除监听。
- `src/preload/index.ts`：只暴露白名单方法，不暴露通用 `ipcRenderer`，不提供读取明文密钥的方法。
- `src/renderer/src/components/ConversationPanel.tsx` 及其上层状态：`assistant` 改接真实服务，`researcher`/`reviewer` 继续保留现有模拟；这不是本轮的改动。

### 7.2 建议的 IPC 通道（提案，未实现）

| 方向 | 建议通道 | 负载 → 返回 |
| --- | --- | --- |
| renderer → main invoke | `llm:get-status` | `()` → `{ credential: LLMCredentialStatus, limits: LLMConversationLimits }` |
| renderer → main invoke | `llm:get-conversation` | `{ role }` → `LLMConversationSnapshot` |
| renderer → main invoke | `llm:send-message` | `{ role, content }` → `LLMSendReceipt`（校验错误以 `LLMErrorInfo` 拒绝）；仅允许 `assistant` |
| renderer → main invoke | `llm:cancel` | `{ role, requestId? }` → `boolean` |
| renderer → main invoke | `llm:save-credential` | `{ apiKey }` → 成功无返回；失败 `LLMErrorInfo`，不回显密钥 |
| renderer → main invoke | `llm:delete-credential` | `()` → `void` |
| renderer → main invoke | `llm:validate-credential` | `()` → `LLMCredentialValidation` |
| main → renderer send | `llm:event` | `LLMStreamEvent`（带 `conversationId` / `requestId` / `role` 用于关联） |

主进程接线示意（未来）：

```ts
const credentialStore = createElectronCredentialStore(app.getPath("userData"));
const provider = new DeepSeekProvider(); // 固定官方地址，无需/不接受 baseUrl
const conversations = new ConversationService({
  provider,
  credentialStore,
  systemPrompt: "……" // 由产品决定
});

const off = conversations.subscribe((event) => {
  // 仅向经过校验的应用窗口发送；事件里没有密钥或原始响应
  appWindow.webContents.send("llm:event", event);
});
```

要求：

- `ipcMain.handle` 的入参必须重新做运行时校验（角色、类型、长度），不要信任渲染层传来的任意 `role`/`model`；不要接受来自渲染层的 base URL 或 provider 类型。
- 只把 `event.sender` 限定为本应用的合法窗口；不要向所有 `webContents` 盲发。
- `llm:save-credential` 是唯一的明文入口（写入），没有任何返回明文密钥的通道。保存后清空渲染层输入。
- IPC 的错误只返回 `LLMErrorInfo`；不得将 `error.stack`、上游响应体或 `apiKey` 发给 renderer。
- 服务级的 `sendMessage` 同步错误（如 `conversation-busy`）应转为 `{ ok: false, error }` 或拒绝值；不要在渲染层猜测错误码。事件监听应先注册再发请求，避免漏掉 `started`。

### 7.3 `ConversationPanel` 适配建议

1. 只在 `activeEmployeeId === "assistant"` 时走 LLM IPC；研发员/审查员继续使用现有的本地模拟回复，不改其行为。
2. 组件挂载时读 `get-status` 和 `get-conversation("assistant")`，并订阅 `llm:event`；卸载时退订。订阅与初始快照之间若有竞态，应以 `requestId` 去重/忽略更旧请求。
3. 事件驱动状态机：
   - `started`：创建带 `requestId` 的 assistant 占位消息，可显示用户消息 `userMessageId`。
   - `text-delta`：只追加到该 `requestId` 的未完成气泡。
   - `completed`：用最终 `text` 替换该气泡，记录 `finishReason` 与 `usage`（`null` 显示为未提供）。
   - `cancelled` / `error`：显示 `error.message` 或“已取消”，可用 `partialText` 作为临时标记；**不要**把 partial text 作为持久/已完成的 assistant 消息，也不要把它发回下一轮上下文（主进程已经保证不会进入）；可在下一次发送时清理该临时气泡。
4. 活跃期间禁用发送或捕获 `conversation-busy`；取消按钮调用 `llm:cancel`。角色切换、重新加载后，必须按 `role` + `conversationId` + `requestId` 过滤旧事件。
5. 只把模型回答当作文本展示；不要用 `eval`、命令解析或自动执行把文本变成动作。首版 provider 未发送 tools，也没有工具/命令/审批/升级入口。
6. 密钥设置 UI：密码输入框 → `llm:save-credential` → 清空本地输入；状态只显示 `configured` / `encryptionAvailable`；“验证”调用 `llm:validate-credential`，不显示密钥。不要在 localStorage、window 状态或日志里保存 Key。
7. 现有 `ConversationMessage`（`id`, `threadId`, `sender`, `body`, `sentAt`, `delivery`）与 `LLMConversationMessage` 字段不同，集成时需要一层映射（例如 `threadId = conversationId`、user 的 `sender = "director"`、assistant 的 `sender = role`）。`ConversationPanel` 当前本地 `threads` 状态需要把 `assistant` 分支替换为 IPC 状态，其他角色的模拟代码保留。
8. 若出现 `safeStorage` 不可用（`credential-store-error`），UI 显示本地中文错误并禁用保存；不要退回 localStorage/明文文件。

## 8. 测试结果与未验证项

### 已完成验证（2026-12-26）

| 验证 | 结果 |
| --- | --- |
| `node src/main/llm/__tests__/run-tests.mjs` | **75 tests / 75 pass / 0 fail / 0 skipped**（D1 34 项保留 + D2 41 项新增；`node:test`，临时目录编译执行） |
| `pnpm typecheck`（`tsc -b`） | 通过（exit 0） |
| `pnpm build` | 通过（exit 0；包含 typecheck 与 electron-vite build） |

测试使用 FakeProvider、mock `fetch`/SSE `Response`、虚构加密器与临时文件，**没有**真实 API Key、没有真实 DeepSeek 请求、没有启动 Electron GUI。覆盖点：

- DeepSeek 模型/端点/默认值、请求体（`stream_options.include_usage`、`max_tokens`、`thinking`）、无 `tools`、密钥不进请求体。
- SSE：一字节一拆的 UTF-8 全部切分点、CRLF/CR 跨块、一包多事件、心跳注释、空行、`data:` 无空格、`[DONE]`、缺失 `[DONE]`、坏 JSON、usage 缺失/畸形/完整、reasoning 隔离、空回答、`aborted` finish reason。
- HTTP 状态 → 错误码、`Retry-After`、网络错误、超时、外部取消、流读取超时（已收到 delta 仍不算完成）、错误/响应原文脱敏。
- API Key 验证 `GET /models` 与空 Key 不发起请求。
- 凭据：只写密文、文件权限、原子替换、更换/删除/幂等、加密不可用失败关闭、损坏密文、校验失败、非法输入不落盘、错误不泄露密钥。
- 会话：事件顺序、system prompt、多轮上下文、角色隔离、独立 ID、重复提交 `conversation-busy`、取消后半截不入上下文、迟到响应被忽略、错误脱敏、缺密钥/存储错误、空白 completed、非流式、字符/条数上限、验证凭据、退订。
- 已收到部分回答后服务只调用 provider 一次（没有静默重试）。

### 未验证 / 后续需要做

- **真实 DeepSeek API**：没有联调 `/models`、`/chat/completions`、真实流式响应、真实 usage、当前限流/错误响应格式；这些只按 2026-12-26 官方文档与 mock 测试核对。首次上机建议用独立测试 Key 做一次 `validateCredential` 和一条短消息的短信流验证。
- **真实 Electron `safeStorage`**：未在打包的 macOS 应用里验证 Keychain 后端、`isEncryptionAvailable()` 行为、重启后的解密持久性。Node 单测只使用虚构加密器。
- **IPC / preload / React**：未实现也未测试；`ConversationPanel` 目前仍是本地模拟。需要由集成负责人按第 7 节接入，并在真实 Electron 窗口里做端到端测试。
- **token 精确上限**：上下文预算是字符数，不是 tokenizer 计数；输出使用 API `max_tokens`。若未来要更精确的输入 token 预算，需要另行接入 tokenizer（本轮无新依赖）。
- 未实现自动重试/退避、跨进程/磁盘会话、长期记忆、多 provider、自定义 Base URL 或代理配置（均为有意不做）。
- 未做超大请求/长期连接压测、真实网络不可用时的超时实测、代理/TLS 环境验证。

### 维护提示

- 官方模型名和 API 参数可能变化；启用新模型前重新核对官方文档并更新 `DEEPSEEK_MODELS`，不要重新加入旧 `deepseek-chat` / `deepseek-reasoner` 名称。
- 任何新增 provider 必须遵守相同的 `LLMProviderEvent` 纯文本事件与 `LLMError` 安全文案约定；不得暴露 reasoning 原文或原始上游错误。
- 保持 `apiKey` 仅主进程、仅请求 `Authorization` 头的边界；不要为了调试方便打印请求头、请求体或 `.env`。
