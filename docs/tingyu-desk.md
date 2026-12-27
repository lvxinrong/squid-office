# 听雨轩正式界面 · OF-012

## 入口和数据边界

src/renderer/src/main.tsx 加载 App.tsx。正式入口的样式由 App 单独导入，旧视觉夹具仍导入 styles/index.css 和原 ConversationPanel。两边共用 conversationText.ts 的员工演示语料。没有新增依赖。旧的独立会话预览保持隔离。

- App 创建一次场景工厂和世界模拟。OfficeDesk 始终在同一位置渲染 OfficeStage，主题仅改变界面颜色，折叠和静观改变容器尺寸。镜头、画面节奏和季节仍归 Observatory 与 studio 管理。默认墨蓝，知墨展开，当前窗口内手动切换，刷新后复位。
- 有工作区桥时，知墨使用原 WorkspaceConversationController。恢复和处理期间允许写新草稿，禁止重复发送。传输失败保留草稿，主进程回执按原控制器的返回结果处理。其他两位员工使用本地模拟。没有桥时三人均为演示。
- useOfficeThreads 按工作区和员工分开存储草稿与模拟线程。延迟回调捕获发起时的键，只有未被再次编辑的已受理草稿才可清空。ChatPane 保留纵向阅读位置、表格和代码横向位置及选区。草稿不写磁盘。输入法保护只过滤候选词回车并在按键抬起时解除，点击发送不受时间窗口限制。
- 消息作为文本渲染，另识别围栏代码和以竖线开头的简单表格。工作区回执可追溯至消息原文，待确认导入可显示清单摘要。未接入正式任务、黑板和信箱，不猜测交付状态。无本机黑板路径或文件读取。
- 顶栏中断会清空本窗口尚未触发的模拟回复并调用既有场景 interrupt。它不能撤回工作区请求或终止外部任务。Esc 只退当前阅读层或退出静观。工作区切换保留原有场景中断逻辑。

## 仅在隔离副本验证

从当前工作树复制 src、package.json、pnpm-lock.yaml、electron.vite.config.mts 和 tsconfig*.json 到临时目录，复用已安装的 node_modules。在副本根目录执行下列命令。浏览器脚本读取独立 Character Lab 已安装的 Playwright，可通过 CHARACTER_LAB 指定它的项目根目录。仅对生产构建做本地文件路由，工作区由测试页注入内存替身。

```sh
pnpm build
s=src/renderer/src
e="$(mktemp -d)"
node "$s/components/__tests__/run-tests.mjs"
node "$s/workspaces/__tests__/run-tests.mjs"
node "$s/world/__tests__/run-tests.mjs"
node "$s/components/__tests__/desk.mjs" "$e"
```

desk.mjs 验证恢复与拒绝、忙碌、多行输入、选词、立即点击、员工和工作区往返、迟到回复、回执追溯、独立中断及静观。组合事件来自浏览器合成。正式 Electron 标题栏、硬件加速、真实输入法和真实工作区仍需另行验证。
