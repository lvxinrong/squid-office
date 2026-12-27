# OF-004 · 听雨轩性能与动作复验

## 边界与版本

在 squid-office 根运行。仅对隔离副本使用 desktop.mjs。保持生产 preload、工作区桥、渲染包和沙箱。测试临时入口拒绝未知 show 调用，禁聚焦、禁激活、禁显示，进程使用全新 userData 和空工作区。合成鼠标事件只投递到隐藏页。没有系统键鼠、联网模型或用户数据。固定窗内 1440 × 900，场景钟为 22:15。十分钟测试每 5 秒轮换对话、镜头、缩放、晴雨和收起状态，每 15 秒采样，每 100 秒整页重建，累计 5 次。后台降频与离屏合成须分开看。

副本 B 为工作树开始状态，C 为本轮候选。旧版文件和校验清单见黑板 base/restore 和 base/snapshot.sha256。原始工作树有未跟踪版本，不可从 HEAD 重置。重新采集时先固定副本，可手动比对快照。如从本轮重建起始版，将 base/restore 中六个文件仅复制到 B 的听雨轩目录，未引用的新脚本不影响基线。mask-only 对照只换入 atlas.ts 和 art/masks.json。

```sh
set -e
T=src/renderer/src/scene/tingyu
Q=$(mktemp -d)
B="$Q/before"
C="$Q/after"
D="$Q/proof"
P="$HOME/codex-workspace/experiments/squid-pixel-craft-poc/.venv/bin/python"
for x in "$B" "$C"; do
  mkdir -p "$x"
  cp -R src package.json tsconfig*.json electron.vite.config.mts pnpm-lock.yaml "$x/"
  ln -s "$PWD/node_modules" "$x/node_modules"
done
# 在此处仅为 B 恢复六个基线文件。仅修改 B 的测试端口。
sed -i '' 's/127.0.0.1:5196/127.0.0.1:5294/' "$B/$T/tools/browser.mjs"
(cd "$B" && pnpm build)
(cd "$C" && pnpm build)
"$P" -B "$T/tools/masks.py" --check
mkdir -p "$D"/{motion,tests/v{2,3,4,5,6,7}}
F="$PWD/$T/tools"
(cd "$B" && node "$F/transfer.mjs") > "$D/motion/before.jsonl"
node "$F/transfer.mjs" > "$D/motion/after.jsonl"
```

先在两个终端分别从 B 和本工程运行回环预览，端口用 5294 和 5196。旧对照 V1 和八组检查沿用 docs/tingyu.md。测试目录每次用新的临时路径。不要在正式工程目录执行隐藏入口改写。

```sh
# 在 B 中执行
pnpm exec vite src/renderer --host 127.0.0.1 --port 5294 --strictPort
# 在本工程另开终端
pnpm exec vite src/renderer --host 127.0.0.1 --port 5196 --strictPort
```

```sh
(cd "$B" && node "$F/repeat.mjs" "$D/repeat" 10)
node "$F/repeat.mjs" "$D/repeat-final" 10
node "$F/gait.mjs" "$D/motion"
node "$F/desktop.mjs" "$D/perf" compare "$B" "$C"
OF_OFFSCREEN=1 node "$F/desktop.mjs" "$D/offscreen" compare "$B" "$C"
node "$F/desktop.mjs" "$D/soak" soak "$B"
OF_UNTHROTTLED=1 node "$F/desktop.mjs" "$D/active" soak "$C"
"$P" -B "$F/measure.py" "$D"
```

compare 交错运行，各五次进程冷起和同进程热重载，不清 OS 文件缓存。指标从正式页面导航起算，ready 是 UI 与画布准备信号，presented 为下一动画帧，selected 为首次合成点击书墙旁审查员后观察到对话切换。不是前台屏幕亮起时间，也不包含启动 Electron 二进制的开销。进程 workingSetSize 以 KiB 提供，JS 堆来自 performance.memory，未强制 GC。GPU 进程内存不能当作显存，纹理只按尺寸估算。results.json 的三元组为中位、最小、最大。两组长测为基线和仅优化掩码的版本，独立进程曾并行运行，脚本和负载差异不适合据此归因内存变化。实际离屏对照使用包含步态的最终渲染包。

## 保留与回退

- 保留原 PNG。新图集通过 pack.py 自动调用 masks.py，也可单独运行 masks.py 重新生成。每次更新都运行 --check 比对两个图集的全部 alpha ≥ 128 位。命中掩码随图集实例释放，JSON 压缩串随模块保留。
- gait.ts 基于当前高清裁切框的头部中心、髋部中线与接缝高度。替换母版需重标定。四拍以每 34 投影单位一拍，行走速度未变。tools/gait.mjs 检查四向轮廓并录像。transfer.mjs 逐事件计时，90 秒仅作死锁保护。
- 局部回退先在副本核对散列，再从 base/restore 恢复 atlas.ts、paint.ts、motion.ts、lab.ts、tools/pack.py、tools/depth.mjs。未引用的新增文件可以保留。若仅回退步态，保留新版 atlas.ts 和 pack.py，恢复 paint.ts 和 motion.ts。切勿覆盖他人的后续修改。重跑初始回归和命中检查。
