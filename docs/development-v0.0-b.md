# V0.0-B 工作区与实验室 · 阶段设计与开发契约

[回到研究院](../README.md) · [V0.0-A](development-v0.0-a.md) · [产品架构](architecture.md) · [LLM Provider](llm-provider.md)

## 1. 目标与非目标

### 目标

- 在主对话中新建、导入、查询和切换实验室；每次只打开一间实验室。
- 一个 `workspaceId` 对应一个项目、一间实验室和一份独立持久记录；同名项目使用不同的运行时 ID。
- 创建成功后产生真实 SQLite 记录和受控项目目录；关闭并重开应用后恢复最近打开的有效实验室。
- 原生目录选择器只允许只读盘点。导入支持仅已提交版本、明确包含本地内容、以及无 Git/无提交的初始快照。
- 所有业务变更通过唯一待确认事项完成，绑定操作、目标、内容摘要和有效期；结果以主进程真实回执为准。
- 保留 V0.0-A 的像素办公室和模拟世界。研发员、审查员、猫以及真实 LLM/Agent 的行为不在本轮扩展。

### 非目标

- 不实现任务派工、代码执行、依赖安装、自动升级、任务沙箱、长期人格记忆或通用 Agent 框架。
- 不接入真实模型、API Key 或网络请求；不修改 DeepSeek Provider、`squid-mind`、`squid-sandbox`。
- 不写回源项目、不同步后续变化、不复制 `.git`、hooks 或任何可执行项目配置。
- 不提供创建/导入按钮、终端、斜杠命令、JSON/YAML 配置入口或任务配置面板。

## 2. 工作区数据模型

公共类型位于 `src/shared/workspace.ts`。

```ts
interface Workspace {
  workspaceId: string                 // "ws-" + randomUUID()
  displayName: string                 // 仅展示；不是文件系统授权或路径
  createdAt: number                   // Unix ms
  lastAccessedAt: number              // Unix ms
  status: "ready"                     // 只有完整记录才进入 SQLite
  sourceType: "created" | "git" | "directory"
  baseline: {
    kind: "empty" | "commit" | "snapshot"
    reference: string | null           // commit SHA 或 null
    fingerprint: string               // 内容清单 SHA-256
  }
  laboratory: {
    laboratoryId: string               // "lab-" + workspaceId 后缀
    workspaceId: string
  }
  storageVersion: 1
  projectDirectory: "project"          // 受控根目录内的固定相对路径
  isOpen: boolean                     // 当前是否打开；同时最多一项为 true
}
```

其他数据：

- `WorkspaceConfirmation`：`confirmationId`、操作类型、显示名、受控存储位置、范围、清单、内容摘要和过期时刻。
- `WorkspaceInventory`：来源类型、基准提交、文件路径/大小/内容摘要、变更标记、排除项、文件数量、总字节和整份清单摘要。
- `WorkspaceOperationReceipt`：真实 `ok/code/message`，可选 `workspace` 或新的 `confirmation`。对话不能根据输入文本自行声明成功。
- `WorkspaceRestoreResult`：全部有效工作区、当前工作区、可报告的恢复错误。恢复失败不会伪造一个 ready 工作区。
- `WorkspaceConversationMessage` 使用现有对话结构并增加可选 `origin: "workspace-receipt"`；未标记的回复仍是模拟消息。

项目名称 trim 后为 1–80 字符，不接受空名称、控制字符、路径分隔符、`.`、`..`、NUL 或穿越表达。显示名不作为受控目录名。

## 3. 生命周期与状态转换

### 3.1 操作状态

```mermaid
stateDiagram-v2
    [*] --> Discussing
    Discussing --> PendingConfirmation: 新建/导入检查完成
    PendingConfirmation --> Discussing: 取消
    PendingConfirmation --> PendingConfirmation: 修改名称/范围，旧确认失效
    PendingConfirmation --> Discussing: 过期
    PendingConfirmation --> Executing: 唯一明确确认
    Executing --> Ready: 暂存校验、复制、原子提交全部成功
    Executing --> Discussing: 源变化/复制失败/存储失败，无可用品
    Ready --> Open: 打开当前实验室
    Open --> Closed: 切换实验室
    Closed --> Open: 恢复/重新打开
```

- 待确认事项只存在于主进程内存，默认有效期 5 分钟，重启即失效。
- 同一时刻对话适配器只允许一个待确认事项；新请求不会悄悄替换它。
- 执行期间同一 `confirmationId` 共享一个 Promise；完成后回执写入 SQLite，重复确认和重试返回同一结果，不重复创建。
- 修改名称或导入范围生成新确认，旧确认不可执行。
- `Ready` 只表示工作区已就绪，不启动任务、安装依赖或访问网络。

### 3.2 工作区状态

- SQLite 中只持久化完整的 `ready` 记录。导入中、复制失败、损坏记录不进入可用列表。
- 每次启动读取 `activeWorkspaceId` 并验证记录、目录和存储版本；有效则恢复，缺失/损坏则报告且不打开。
- 打开工作区更新 `activeWorkspaceId` 与 `lastAccessedAt`，不写项目文件，不触发执行。
- 切换只改变当前实验室和对话上下文，不改变世界模拟时钟，不授予任何源目录权限。

## 4. 新建与导入时序

### 新建

```mermaid
sequenceDiagram
    participant Director as 院长
    participant UI as 主对话适配器
    participant Runtime as 主进程运行时
    participant Store as SQLite/受控目录

    Director->>UI: 创建一个 K 线大模型实验室
    UI->>Runtime: prepareCreate(displayName)
    Runtime->>Runtime: 校验名称，生成 workspaceId/confirmationId
    Runtime-->>UI: 项目名、存储位置、初始环境、默认权限、待确认操作
    UI-->>Director: 请确认创建；也可修改名称或取消
    Director->>UI: 确认创建
    UI->>Runtime: confirmOperation(confirmationId)
    Runtime->>Runtime: 校验待确认项、目标、有效期
    Runtime->>Store: 创建暂存目录；事务写入记录并激活
    Store-->>Runtime: 真实持久化回执
    Runtime-->>UI: 同一 workspaceId 的成功回执
    UI-->>Director: 实验室已创建；未派工、未联网
```

### 导入

```mermaid
sequenceDiagram
    participant Director as 院长
    participant UI as 主对话适配器
    participant Runtime as 主进程运行时
    participant Source as 临时源项目
    participant Store as SQLite/受控目录

    Director->>UI: 导入项目（仅已提交/包含本地内容）
    UI->>Runtime: prepareImport(scope)
    Runtime->>Director: 原生目录选择器（可取消）
    Director->>Runtime: 选择目录
    Runtime->>Source: 只读 Git/文件清单与内容摘要
    Source-->>Runtime: 基准、暂存/未暂存/未跟踪、排除项、数量与大小
    Runtime-->>UI: 导入范围、清单和确认项
    UI-->>Director: 请确认；确认前不会复制或修改
    Director->>UI: 确认导入
    UI->>Runtime: confirmOperation(confirmationId)
    Runtime->>Source: 重新核对同一清单和内容
    alt 源发生变化
        Runtime-->>UI: source-changed，要求重新盘点
    else 内容一致
        Runtime->>Store: 暂存复制 → 原子 rename → SQLite 事务
        Store-->>Runtime: 成功回执
    end
    Runtime-->>UI: 真实结果；失败清理暂存，不出现可用品
```

## 5. 实验室与工作区绑定

- `laboratoryId` 从 `workspaceId` 派生且全局唯一，数据库同时保存两者并校验一致性。
- 顶部状态栏显示当前 `displayName`，没有打开的工作区时显示“乌贼研究院”。
- 当前工作区通过 `app_state.activeWorkspaceId` 恢复；列表查询和打开都使用固定 ID，名称只用于展示和对话查找。
- 对话适配器按 `workspaceId` 分区保存回执与项目记录；切换后不能读取另一工作区的回执。研发员和审查员继续只响应主动提问。
- 世界快照继续是明确的演示数据，不能当作工作区真实任务记录。

## 6. 进程职责与信任边界

| 层 | 职责 | 不得执行 |
| --- | --- | --- |
| Electron 主进程 | SQLite、待确认项、Git/文件盘点、原生目录选择器、暂存复制、原子提交、恢复、固定 IPC 校验 | 不信任名称/路径/模型文本；不执行源脚本、hooks、过滤器；不把敏感文件读入清单 |
| preload | 暴露固定强类型方法：准备、修改、确认、取消、列表、打开、恢复 | 不暴露通用 IPC、任意文件/路径/命令/Git、密钥或 Node API |
| Renderer 业务适配器 | 有限中文意图解析、单个待确认上下文、展示真实回执、按工作区隔离消息 | 不直接写文件、不生成授权、不绕过主进程 |
| React | 呈现世界、实验室名称和对话；保持唯一员工选中状态 | 不实现业务状态机、不把文本当授权、不直接访问 Node |

可信运行时只接受 `confirmationId`，实际文件操作所需的路径、清单、摘要和权限都由主进程保存。渲染层文本不能指定任意源路径或目的路径。

## 7. IPC 契约

通道常量位于 `src/shared/workspace.ts`，所有输入在主进程重新校验。

| 方法 | 输入 → 输出 | 副作用/权限 |
| --- | --- | --- |
| `workspaces:prepare-create` | `{ displayName }` → `WorkspaceOperationReceipt<confirmation>` | 仅建立内存提案 |
| `workspaces:update-create-name` | `{ confirmationId, displayName }` → 新 confirmation | 使旧确认失效 |
| `workspaces:prepare-import` | `{ scope }` → confirmation / cancelled | 用户已提出导入才调用原生选择器；只读盘点 |
| `workspaces:confirm-operation` | `{ confirmationId }` → workspace receipt | 执行唯一有效待确认操作；幂等 |
| `workspaces:cancel-operation` | `{ confirmationId }` → cancelled receipt | 取消内存提案，不写项目 |
| `workspaces:list` | `()` → `Workspace[]` | 只读 |
| `workspaces:open` | `{ workspaceId }` → workspace receipt | 打开已有 ID，更新最近访问 |
| `workspaces:restore` | `()` → `WorkspaceRestoreResult` | 恢复最近有效 ID；明确报告损坏 |

`scope` 只允许 `committed | working-tree | initial-snapshot`。`workspaceId`、`confirmationId` 校验格式、长度和所属记录；无效 ID、非法名称、错误类型和未知 scope 返回 `invalid-input`。不返回源目录的任意读写能力。

## 8. 本地存储与迁移

采用 Electron/Node 24 已验证可用的内置 `node:sqlite`，无需新增依赖。SQLite 保存权威记录；文件复制先进入同文件系统暂存目录，成功校验后原子重命名，再在 SQLite 事务中激活。

```text
开发：<userData>/workspaces-dev/
生产：<userData>/workspaces/
测试：调用方注入的 mkdtemp 目录，禁止环境默认值
<root>/
├── registry.sqlite
├── <workspaceId>/
│   └── project/               # 导入内容或新建的空目录
└── .staging-<workspaceId>/    # 导入期间的临时目录，成功即 rename
```

表：

- `schema_meta(version)`：当前结构版本，V1。
- `workspaces`：项目身份、显示名、时间、来源、基准、实验室、目录和存储版本。
- `app_state`：当前 `activeWorkspaceId` 等运行时字段。
- `operation_receipts`：已完成确认的回执，支持重复确认幂等。

迁移策略：以事务设置 `PRAGMA user_version = 1`；后续版本只能增加可迁移结构，先在事务中备份并验证。未知更高版本按 `storage-version-unsupported` 拒绝打开。SQLite 打开失败、约束失败或文件损坏均明确报告，原文件保留，禁止静默删库重建。

## 9. 失败与恢复

- **名称/参数错误**：在提案阶段拒绝，无目录和数据库写入。
- **选择器取消/对话取消**：不复制、不激活；已有实验室保持可用。
- **源目录不是 Git、没有提交或为空**：显示实际状态，可建立初始快照；不会谎称存在基准提交。
- **默认排除**：`.git`、凭据、私钥、敏感环境文件、依赖目录、构建产物/缓存、日志、IDE 缓存和符号链接。默认只读元数据，不读取敏感内容。
- **越界符号链接**：`lstat` 识别并跳过；提交中的 symlink 同样排除。复制使用安全相对路径和 `O_NOFOLLOW`，不允许逃出目标根目录。
- **检查后源变化**：比较整份清单和每个文件摘要；`source-changed` 使确认失效，要求重新盘点。
- **复制/写盘失败**：删除暂存目录，保留原项目和旧工作区，不生成 ready 记录。
- **数据库失败/中断**：回滚事务，清理已暂存内容；启动恢复报告 `storage-corrupt` / `storage-missing`。只清理明确属于本应用的 `.staging-ws-*` 未完成目录；未登记的 `ws-*` 目录一律保留并报告，不能仅凭名称或登记列表差集删除。
- **Git 只读执行**：固定 `--no-optional-locks`，并使用空属性树 `GIT_ATTR_SOURCE=4b825dc642cb6eb9a060e54bf8d69288fbee4904`，确保 `.gitattributes` 和外部过滤器不能变成程序执行入口。
- **重复请求**：执行中共享结果，完成后读取持久回执；并发和重复确认不创建多个工作区。
- **规模限制**：最多 10,000 个文件、总计 100 MiB、单文件 10 MiB；超限在确认前拒绝，避免不可控复制。

## 10. 与 squid-mind / squid-sandbox 的接口边界

### squid-mind

- Office 向对话适配器提供有限意图、当前工作区、真实操作回执和待确认状态；不提供文件系统权限。
- Mind 未来可替换中文意图解析，但不能直接调用存储。它只能提出操作草案，由 Office 运行时再次校验并维护院长确认。
- 项目事实与员工人格记忆分开。Office 的 `workspaceId` 可作为 Mind 的项目上下文键，不能混用为员工记忆主键。

### squid-sandbox

- 后续只传入 `workspaceId`、`baseline`、明确的任务快照和限定输入清单；不传整个应用数据目录或源目录。
- 工作区项目目录不是沙箱。执行前必须由 Sandbox 创建独立执行副本并重新校验权限。
- Office 不执行脚本、安装依赖或调用沙箱 API；本轮也没有 `sandboxId`、任务状态或执行事件。

## 11. 自动化验收标准

### 领域与授权

- 正常创建、重复/并发确认、取消、改名使旧确认失效、过期/模糊确认、非法名称和同名身份隔离。
- 多个待确认事项下不执行歧义操作；未授权或不存在的工作区不能打开。

### 持久化与恢复

- 重启恢复最近工作区、多工作区隔离、重复请求幂等、非法 SQLite/缺失内容明确失败。
- 测试目录与正式目录完全隔离；源项目和未提交内容保持不变。

### 导入

- 空目录、无提交仓库、已提交/暂存/未暂存/未跟踪文件、敏感文件排除、越界链接、源变化、复制失败清理、初始快照与已提交导入。
- 不复制 `.git`、不执行 hooks/外部过滤器，导入后内容与源目录解耦。

### IPC 与界面

- 非法参数、未知 scope、无效确认/工作区 ID、未授权操作被拒绝。
- 主对话完成创建→修改名称→确认、导入临时项目→切换、查询列表；真实回执与模拟回复有明确标记。
- 正式 Electron 重启恢复最近实验室，像素世界与 DPI/生命周期回归不破坏。

### 工程

- `node src/main/workspaces/__tests__/run-tests.mjs`
- `node src/renderer/src/workspaces/__tests__/run-tests.mjs`
- 保留 `world`、OfficeStage、LLM Provider 等原有测试。
- `pnpm typecheck` 与 `pnpm build` 通过；正式 Electron 做一次创建、导入、切换和重启验收。

## 12. 实施与验收记录

- 世界回归 49 项、OfficeStage 回归 15 项、LLM 回归 75 项、主进程工作区测试 17 组、对话适配器测试 17 项全部通过。
- 主进程测试使用真实临时 SQLite 数据库与 Git 项目，覆盖敏感文件、符号链接、hooks/外部过滤器、源变化、复制失败、孤儿目录清理和损坏恢复。
- 正式 Electron 使用独立临时存储目录完成：修改名称后创建、重复确认、查询列表、按 workspaceId 切换，以及关闭后恢复导入实验室。导入文件同时包含暂存和未跟踪内容，敏感文件没有进入受控目录。
- 原生系统目录选择器不做桌面焦点自动化；其 Electron API 调用已接入，目录选择与后续导入的独立验证由无头业务测试和上述正式窗口验证共同覆盖。仍需人工做一次系统原生目录选择器冒烟测试。

## 14. 第 3 轮恢复与范围加固

- **在途导入租约**：`.staging-<workspaceId>/operation.json` 记录 confirmationId、workspaceId、ownerRunId 和 updatedAt。恢复只回收归属明确且已过期的中断租约；同实例或同根第二实例的活跃复制都不会被清理。
- **最终副本完整性**：提交前调用 `verifySnapshotCompleteness`，逐项核对文件数量、大小和 SHA-256。即使外部删除或恢复清掉文件，缺项也返回 import-failed，绝不生成 ready 记录。
- **范围重选**：主进程在目录选择开始前淘汰旧 import pending，控制器先清空旧 pending。取消、异常、无效路径或新盘点成功后，旧确认都不能执行；成功的新盘点生成新确认。
- **确认清单**：确认前展示来源名称和纳入/排除示例，可用“查看纳入清单”“查看排除清单”“继续查看清单”分页核对。
- **恢复一致性**：存在未登记 `ws-*` 目录时，恢复结果和后续 `listWorkspaces` 全部 `isOpen=false`，不会误报已打开。
- **IPC 收尾**：不再接受无 sender 的调用。真实生产 BrowserWindow、完整 sender、主框架及精确生产文件 URL/开发源必须通过；测试夹具也使用完整事件。
- **验证**：主进程 17 组、对话 17 项全部通过；`KM-001-r1.mjs` 与 `KM-001-r2.mjs` 均 **15/15 通过**。真实生产 BrowserWindow IPC 创建回执成功。

## 13. 第 2 轮加固记录

- **数据保护**：缺库且已有项目目录时拒绝创建空登记库；缺库和未登记目录只报告不删除。`Workspace.status` 增加 `unavailable`，目录缺失时列表、恢复与打开统一为不可打开。
- **Git 路径**：`WorkspaceInventory` 增加 `repositoryPrefix`，提交对象按仓库前缀读取，状态文件按所选目录相对路径盘点，未跟踪目录展开到单个文件。
- **对话授权**：只有 `确认创建` / `确认导入` 能匹配对应操作；范围变化重新盘点并淘汰旧确认；只有明确打开指令才切换，目录名和重复项的 workspaceId 均用于消歧。
- **执行与 IPC**：执行中或已完成操作返回 `operation-busy`，不得再返回 cancelled。IPC 必须提供完整 sender，主进程通过 `WorkspaceIpcRegistrationOptions.getWindow` 注入当前 BrowserWindow，同时校验 sender、主框架和精确的开发/生产入口；`productionUrl` 与 `developmentOrigin` 可显式覆盖默认值。
- **验证**：项目主进程 16 组、对话 14 项全部通过；黑板独立脚本 `KM-001-r1.mjs` **15/15 通过**。真实生产 BrowserWindow IPC 创建回执成功，未登记项目及原始文件均保留。
