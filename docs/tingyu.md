# 听雨轩 · 正式渲染入口与复验

从 squid-office 根目录运行。日常桌面入口用 `pnpm dev`，会启动 Electron。只看渲染界面可用下列命令，打开 http://127.0.0.1:5196/ 。无 preload 的浏览器只展示演示对话，不读写工作区。桌面沿用既有 workspaces 网关、确认与恢复逻辑。模拟世界和工作区回执都不能作为模型实际完成的证据。

```sh
pnpm exec vite src/renderer --host 127.0.0.1 --port 5196 --strictPort
```

1. 点击角色或名册，切换对话。收起栏后再次点人。底部选工位、特写，滚轮在指针处缩放，按住左键拖动，复位恢复全景。可放大左下角看大宝。设置切换明暗外壳、庭院落雨、减少动态效果，Esc 返回。天气只取本地偏好，时钟每帧读取本地日期，按分钟更新指针。减少动态效果或系统媒体偏好会停雨丝、水纹，不会冻结工作状态。
2. 在同一端口访问 `/src/scene/tingyu/lab.html`，点击“两人到访”，等两人坐下，再点一次到访使后两位等待。点“交卷”后观察离场、释放和补位。用“摸猫”及“特写”检查掌心。切换时段会循环展示入夜、雨夜、晴天。这里的来客、时间和角色动作均为隔离模拟。
3. `/src/scene/tingyu/proof.html` 供动作定帧和前后遮挡测试使用。`/src/scene/tingyu/tray.html` 只演示亮暗菜单栏模板。宿主当前没有托盘，未来由主进程在 app.whenReady 后将 SquidTemplate.svg 按 20/40 px 栅格化，创建模板 nativeImage 和 Tray，持有引用，退出时销毁。未改宿主、权限和后台策略。
4. 对照 V1 用另一终端运行 `pnpm exec vite --config src/renderer/src/scene/v1/vite.config.mts` 后访问 http://127.0.0.1:5187/ 。

## 数据边界

- App 只给名册投影知墨的显示名，不改 EmployeeId、WorldSnapshot、工作区、会话或事件源。OfficeStageRuntime 向工厂补充可选 canvas，旧工厂保持可调用。未调整模型路由、鉴权、IPC 或中止语义。
- space.ts 定义 1670 × 941 投影下的接触点、占地、席位和绘制尺寸。routes.ts 在 10 单位格上求路，纵向行程按两倍计，禁切墙角。motion.ts 用旧 WORKSTATIONS 的目标、会话状态和猫状态驱动投影层，按真实步长插值。保持旧 16 × 12 逻辑世界，投影轨迹并非其每格的复刻。闲置时猫的落地、爬架附近、回沙发和摸猫是演出，不能据此推断业务状态。三席以外，靠窗位置留给 Kimi，没有创建第四个会话。
- 来客适配入口为 studio 的 connect 回调提供的 Controls.visit。传入 `{ key: 'job-42', kind: 'arrival' }`，复核阶段传同 key 的 submit，或传 cancel。key 应为一次到访唯一的非敏感标识。单场景以队列和两个位置管理来客，只在离场后重用位置。已结束的 key 在该场景存活期间去重，销毁后释放。未到复核阶段的 submit 不生效。临审复用同一套审查员造型，以徽签与实例区分。正式入口没有模拟按钮，也没有任职事件订阅。接真实协议需先明确实例 ID、重放和撤销顺序，再由受信数据源投递，禁止用视觉事件写回任务。
- 资源在场景建立时加载一次，同一分辨率跨镜头复用。像素掩码按 alpha ≥ 128 命中，家具、猫、访客阻断背后员工。工作手和掌心有单独前景。图集、光照纹理、监听和图层在销毁时释放。未在只有 2048 纹理上限的设备验证。

## 母版与复现

本项目按 OF-003 授权在研究院本地使用。source/design.png 为已选 OF-002 R3 构图和门帘来源，source/NE.png 为已验收知墨 P0 背向走路。V1 的 cast-256、planes-256、dabao 与 poses.json 提供已有角色和触点。其余 room、props、team、sit、cat 来自本轮 OpenAI 原生生成，提示记录在 source/prompts.md。没有使用私人照片、商业图库、第三方游戏资源或对外发布授权。旧图和母版保留在工程内，构建只引用打包后的美术。家具表面的小道具多随桌面成组，独立分离的是可遮挡主体、显示器、手、书写动作与灯光。中性底图保留材料自身的明暗。

```sh
T=src/renderer/src/scene/tingyu
export CHARACTER_LAB="$HOME/codex-workspace/experiments/squid-pixel-craft-poc"
"$CHARACTER_LAB/.venv/bin/python" -B "$T/tools/pack.py"
```

打包器依赖 Pillow 和 NumPy，仅操作本目录 art。先分离建筑与地板，再按格切片、去色键、裁透明边、保存锚点偏移，校验掌心和纸笔键盘区域。PNG 与 JSON 成对生成。重建不会发起生图请求。接触校验是像素范围检查，仍需看截图和录屏判断动作。

## 回归

本轮 Node 24.9.0，pnpm 10.24.0。浏览器脚本只借用 CHARACTER_LAB 里的 Playwright 和 Chromium。先启动上述两个回环入口，在项目根另开终端。以下 shell 代码会在临时目录新建证据。

```sh
set -e
T=src/renderer/src/scene/tingyu
Q=$(mktemp -d)
mkdir -p "$Q"/v{2,3,4,5,6,7}
pnpm typecheck
pnpm build
for d in renderer/src/scene renderer/src/scene/tools renderer/src/scene/dev renderer/src/components renderer/src/world renderer/src/workspaces main/workspaces main/llm
do
  node "src/$d/__tests__/run-tests.mjs"
done
bash src/renderer/src/scene/tools/build-assets.sh --check
for t in routes guests life poses depth hit tray weather bundle bench
do
  node "$T/tools/$t.mjs" "$Q"
done
node "$T/tools/formal.mjs" "$Q" --record
node "$T/tools/movie.mjs" "$Q"
```

formal 使用注入的隔离工作区响应。bundle 通过 Playwright 从 out/renderer 直接应答，不需要真实主进程。bench 用两端独立上下文交叉采样，各两轮，统一窗口、DPR 和渲染器。到可用为导航到就绪信号后再过两帧，预热 1.2 秒后采集 90 个 requestAnimationFrame 间隔。JS 堆为瞬时采样，未强制回收。两页 UI 和画布实占不同，数据反映整个页面，不能折算成纯绘制开销。

## 局部回退

在 App.tsx 恢复从 scene/createOfficeScene 导入工厂，去掉 studio 实例、controls、Observatory，面板改回原快照并去掉 panelWorld。可保留可选 canvas，旧工厂会忽略。若需同时切回旧外观，去掉 styles/index.css 最后一条听雨轩导入并将 scene/portraits.ts 恢复为原 assets 取图。不要还原整个工作树、共享会话改动、猫素材或 V1。重跑类型检查、构建和八组测试。
