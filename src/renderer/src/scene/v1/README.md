# 窗边的一天 · OF-001 V1

独立的 PixiJS 8 观察样板。项目根目录运行以下命令，浏览器打开 [本机预览](http://127.0.0.1:5187/)。

```sh
pnpm exec vite --config src/renderer/src/scene/v1/vite.config.mts
```

- 新版全景中点击员工只会选中。底部的按钮切换模拟片段，行走 24 拍后切到摸大宝。按空格暂停，方括号逐帧，Esc 复位。拖动和滚轮只改变镜头。
- 工位和特写跟随知墨。显示检查可改图集、查看包围盒、脚底锚点与接触点，或观察大宝小憩。熟睡仅是独立演示状态。
- 旧版全景使用原场景工厂和确定性模拟快照。高清对照在一块画布尺寸上比较三个版本。知墨 P0 打开验收版的四方向和日常动作。角色实验室保留早期 PoC 的新旧对比、图集和微型办公室，里面的人物属于早期实验。
- 独立页从本地既有交付物读取。换机时可设置环境变量 CHARACTER_LAB 指向包含 Character-Lab.html 和 Playwright 的 PoC 目录，INKY_P0 指向已验收 preview.html 的完整路径。Vite 构建会把这两个可用页面放进静态包。
- 新版只借用选人回调和快照身份，动作由本地时钟驱动。工位坐标、镜头、动作选择以及大宝回应均与正式世界隔离。没有增加业务命令或接入真实会话。

## 重建与复验

运行 Python 时使用独立环境中的 Pillow 与 NumPy。所有生图结果均在本地，不需调用 API。先运行以下命令可重建 V1 资源。不要在浏览器自动化采样过程中重建。

```sh
V=src/renderer/src/scene/v1
PY="$HOME/codex-workspace/experiments/squid-pixel-craft-poc/.venv/bin/python"
"$PY" -B "$V/tools/office.py"
"$PY" -B "$V/tools/people.py"
"$PY" -B "$V/tools/contact.py"
pnpm typecheck
for d in scene scene/tools scene/dev components world; do node "src/renderer/src/$d/__tests__/run-tests.mjs" || exit 1; done
bash src/renderer/src/scene/tools/build-assets.sh --check
pnpm exec vite build --config "$V/vite.config.mts"
```

启动独立预览后，在另一终端从项目根目录运行。浏览器采样包含两个 DPR、零资源错误、选人、生命周期、镜头、逐帧、两份实验室和四组关键帧。动图是无头截图序列的定时回放，性能数字来自浏览器采样。

```sh
V=src/renderer/src/scene/v1
node "$V/tools/verify.mjs" /private/tmp/of001-check
"$HOME/codex-workspace/experiments/squid-pixel-craft-poc/.venv/bin/python" -B "$V/tools/reel.py" /private/tmp/of001-check
```

## 资源与坐标

tools/source 收录母版、已验收的 idle 和 SE、五组生成的原始图和各自提示词。keys、notes、pet 分别使用母版及同名 -ref 姿势卡。team 使用 team-ref 和键盘动作。cat 只输入镜像的 cat_chibi 骨架卡与文字，没有照片。四张人形动作卡来自本轮早期程序绘制。办公室为本地整数像素绘制，窗光与灯光为独立纹理。上游 [nb3-pixel-character-craft](https://github.com/cayden970207/nb3-pixel-character-craft/tree/519beae0b306bdc26e19b371b8ad16fd8456d641) 用于已验收的人物步态和猫参考骨架。见 tools/NOTICE.txt。stride.json 为早期骨架参考，最终场景的步距跟随验收版图集的着地标记。

art/cast-* 按待机、行走、敲键盘、写手记、摸猫、研发员和审查员排列。art/planes-* 将坐姿拆成桌下与桌上两部分，逐帧叠回后校验一致性。art/poses.json 是按 256 格记录的局部像素坐标。待机与行走锚点 (128,240)，其他动作 (128,230)。大宝在独立的 192×144 格里。接触检查采用手工标点及图像邻域，输出掌心与猫头纵向间距、支撑脚半周期采样、笔纸与键盘邻域像素计数、头顶纹理变化和缩图误差。它们是局部复核工具，不能证明物理碰撞或步态完全正确。
