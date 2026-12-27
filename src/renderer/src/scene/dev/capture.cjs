#!/usr/bin/env node
/**
 * 视觉验收截图：用 Electron 打开夹具页面，按预设的窗口尺寸和查询参数截图。
 *
 * 用法（仓库根目录）：
 *   1. 启动夹具开发服务器：
 *      npx vite --config src/renderer/src/scene/dev/vite.config.mts
 *   2. 另开一个终端运行截图：
 *      npx electron src/renderer/src/scene/dev/capture.cjs --out node_modules/.cache/squid-scene-shots
 *
 * 可选参数：
 *   --only 01,04      只截取名字以这些前缀开头的镜头（可以选中默认不执行的探针镜头）
 *   --base <地址>     夹具页面地址（默认 http://127.0.0.1:5199/src/scene/dev/fixture.html）
 *   --scale <倍数>    强制设备像素比（默认用显示器本身的）
 *   --allow-asset-errors  允许页面出现 [像素资源] 错误（只在验证占位兜底时用）
 *   --headed          显示窗口（人工调试用）。默认窗口是隐藏的，不抢系统焦点。
 *
 * 判定规则（不允许假通过）：
 *   - 参数缺失、空值、非法取值直接报错；每个显式前缀都必须匹配到镜头，否则整体失败；
 *   - 参数与镜头校验在清理旧截图和创建窗口之前完成；
 *   - 夹具报告 phase=failed（等待目标状态超时等）直接算失败；
 *   - 资源加载完成、世界状态满足、场景绘制完成三项必须分别确认；
 *   - 请求了 until 的镜头必须真的达到目标状态；
 *   - 点击和动画稳定之后、截图之前必须重新完整校验一次，截图之后还要再确认一次；
 *   - 请求了点选的镜头必须用真实鼠标事件点中员工，并核对场景选中、面板激活身份、
 *     面板显示的姓名、面板展开状态，以及点击前后确实发生了变化；
 *   - 页面出现 [像素资源] 错误也算失败；
 *   - 默认模式下窗口一旦获得焦点就算失败，不会回退到前台窗口。
 *
 * 进程生命周期：
 *   每个镜头用一个独立的窗口，窗口用完就销毁。窗口全部销毁时 Electron 默认会结束整个应用，
 *   所以这里接管 window-all-closed，任务没跑完就不退出；退出码只由本脚本在全部镜头跑完后决定。
 *
 * 清单语义：manifest.json 只记录本轮。
 *   requested 本轮应执行的镜头，executed 本轮真正成功的镜头，failures 本轮最终失败的镜头。
 *   运行开始时先删掉本轮范围内的旧截图和旧清单，旧文件不会掩盖本轮没执行的事实。
 *
 * 截图期间不要同时开别的 Electron 窗口，窗口被遮挡时页面会停摆，夹具就等不到就绪信号。
 */
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const {
  CaptureError,
  PANEL_PROBE_SCRIPT,
  parseArgs,
  selectShots,
  validateCaptureRect,
  validateClick,
  validateFocus,
  validateImageSize,
  validateStatus
} = require("./capture-core.cjs");

// 关键：镜头窗口销毁后不能让 Electron 自己结束进程，验收任务必须继续跑完。
app.on("window-all-closed", () => {});

/**
 * 焦点轨迹：应用级的焦点事件全局监听，按"当前镜头"归账。
 * 只在截图后采样一次不够，窗口可能在启动或加载过程中短暂获得过焦点。
 */
let currentTrace = null;

function recordFocusEvent(type) {
  if (currentTrace === null) {
    return;
  }
  currentTrace.events.push({ type, atMs: Date.now() - currentTrace.startedAt });
}

app.on("browser-window-focus", () => recordFocusEvent("app-focus"));
app.on("activate", () => recordFocusEvent("app-activate"));

const READY_TIMEOUT_MS = 240000;
const ATTEMPTS = 2;

/** 局部特写用的窗口：舞台正好是 984×584，相机取整数倍，像素完全均匀。 */
const CLOSEUP = { width: 1048, height: 624 };

/**
 * 证据镜头：冻结动画后精确落在某一帧，用来比较打字的两帧、等待姿态和工位特写。
 * 都是探针，默认不执行，只在 --only 显式选中时跑。
 */
const EVIDENCE_PROBES = ["assistant", "researcher", "reviewer"].flatMap((id) => [
  {
    name: "probe-typing-" + id + "-frame-a",
    ...CLOSEUP,
    query: "panel=collapsed&select=none&zoom=6&focus=" + id + "&until=" + id + "-working&animfreeze=1",
    clip: true,
    probe: true
  },
  {
    name: "probe-typing-" + id + "-frame-b",
    ...CLOSEUP,
    query:
      "panel=collapsed&select=none&zoom=6&focus=" + id + "&until=" + id + "-working&animfreeze=1&animstep=240",
    clip: true,
    probe: true
  },
  {
    name: "probe-wait-" + id,
    ...CLOSEUP,
    query: "panel=collapsed&select=none&zoom=6&focus=" + id + "&until=" + id + "-waiting&animfreeze=1",
    clip: true,
    probe: true
  }
]);

/**
 * 猫趴键盘的镜头：三个工位各两张（员工在座、员工离开）。
 * 种子与等待上限来自离线搜索（node_modules/.cache/squid-seed-search）：
 * 猫只有在监工之后才会去趴键盘，所以要等世界跑到那一刻。
 *
 * 两组镜头：
 *   probe-cat-replay-*    手动时钟回放（clock=manual）：世界按固定起点、每步 100 毫秒推进，
 *                         推进到条件满足就停，结果可重复，是工位证据的主来源。
 *   probe-cat-keyboard-*  真实时钟冒烟：保留实时路径，验证真实时间下也能走到同一状态。
 *
 * 都是探针，默认不执行，只在 --only 显式选中时跑。
 */
const CAT_SEEDS = [
  { id: "assistant", seed: 8, awaySeed: 16 },
  { id: "researcher", seed: 102, awaySeed: 102 },
  { id: "reviewer", seed: 7, awaySeed: 33 }
];

function catKeyboardShots(namePrefix, extraQuery) {
  return CAT_SEEDS.flatMap((item) => [
    {
      name: namePrefix + item.id,
      ...CLOSEUP,
      query:
        "panel=collapsed&select=none&zoom=6&focus=desk-" +
        item.id +
        "&until=cat-keyboard-" +
        item.id +
        "&seed=" +
        item.seed +
        "&maxwait=180000" +
        extraQuery,
      clip: true,
      probe: true
    },
    {
      name: namePrefix + item.id + "-away",
      ...CLOSEUP,
      query:
        "panel=collapsed&select=none&zoom=6&focus=desk-" +
        item.id +
        "&until=cat-keyboard-" +
        item.id +
        "-away&seed=" +
        item.awaySeed +
        "&maxwait=180000" +
        extraQuery,
      clip: true,
      probe: true
    }
  ]);
}

/** 手动时钟回放：工位证据的主来源。 */
const CAT_REPLAY_PROBES = catKeyboardShots("probe-cat-replay-", "&clock=manual");
/** 真实时钟冒烟：保留实时路径。 */
const CAT_KEYBOARD_PROBES = catKeyboardShots("probe-cat-keyboard-", "");

/**
 * 镜头表：名字、窗口内容区尺寸、查询参数、是否只截取夹具给出的取景框、是否真实点选。
 * probe 为真的镜头只在 --only 显式选中时执行，用来验证"条件永远不满足"时的失败路径。
 */
const SHOTS = [
  { name: "01-panorama-1440x900-panel-open", width: 1440, height: 900, query: "panel=open&select=assistant&until=assistant-working&chat=long" },
  { name: "02-panorama-1440x900-panel-collapsed", width: 1440, height: 900, query: "panel=collapsed&select=none&until=any-working" },
  { name: "03-layout-1280x800", width: 1280, height: 800, query: "panel=open&select=researcher&until=researcher-working" },
  { name: "04-layout-1024x700", width: 1024, height: 700, query: "panel=open&select=assistant&until=any-working" },
  { name: "05-layout-820x600", width: 820, height: 600, query: "panel=open&select=assistant&until=any-working" },
  { name: "06-closeup-bookshelf", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=bookshelf", clip: true },
  { name: "07a-closeup-desk-assistant", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=desk-assistant&until=assistant-working", clip: true },
  { name: "07b-closeup-desk-researcher", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=desk-researcher&until=researcher-working", clip: true },
  { name: "07c-closeup-desk-reviewer", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=desk-reviewer&until=reviewer-working", clip: true },
  { name: "08-closeup-sofa", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=sofa", clip: true },
  { name: "09a-closeup-cat-sleeping", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=cat&until=cat-sleeping", clip: true },
  { name: "09b-closeup-cat-eating", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=cat&until=cat-eating", clip: true },
  { name: "09c-closeup-cat-keyboard", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=cat&until=cat-keyboard", clip: true },
  { name: "10-selected-by-real-click", width: 1440, height: 900, query: "panel=collapsed&select=none&until=reviewer-working", click: "reviewer" },
  { name: "11-shared-texture-lifetime", width: 1440, height: 900, query: "panel=collapsed&select=none&until=any-working&twin=1" },
  // 接缝回归：这两档窗口让相机落在分数倍上（1.42 与 0.81 个设备像素），专门用来看地板和墙面。
  { name: "12-seam-check-fractional-nearest", width: 764, height: 640, query: "panel=collapsed&select=none&until=any-working" },
  { name: "13-seam-check-fractional-linear", width: 464, height: 340, query: "panel=collapsed&select=none&until=any-working" },
  { name: "14-closeup-coffee-corner", ...CLOSEUP, query: "panel=collapsed&select=none&zoom=3&focus=water-cooler", clip: true },
  // 探针：等待一个永远不满足的条件，用来验证"条件超时必须判失败"。
  { name: "probe-condition-timeout", ...CLOSEUP, query: "panel=collapsed&select=none&until=never&maxwait=4000", probe: true },
  // 探针：首次就绪之后、截图之前状态变成 failed，用来验证"截图前必须重新校验最终状态"。
  { name: "probe-ready-then-failed", ...CLOSEUP, query: "panel=collapsed&select=none&until=any-working&failafter=350", probe: true },
  // 探针：真实点选选中审查员，但面板被钉在院长助理上，用来验证"面板身份不符必须判失败"。
  {
    name: "probe-click-wrong-panel",
    width: 1440,
    height: 900,
    query: "panel=collapsed&select=none&until=reviewer-working&panelpin=assistant",
    click: "reviewer",
    probe: true
  },
  ...EVIDENCE_PROBES,
  ...CAT_REPLAY_PROBES,
  ...CAT_KEYBOARD_PROBES
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readStatus(win) {
  return win.webContents.executeJavaScript(
    "window.__fixtureStatus ? window.__fixtureStatus() : null"
  );
}

function readPanel(win) {
  return win.webContents.executeJavaScript(PANEL_PROBE_SCRIPT);
}

/** 从页面拿员工名单：ID、显示名、职位和名册顺序，都不写死在脚本里。 */
async function readExpectedEmployee(win, id) {
  const employees = await win.webContents.executeJavaScript(
    "window.__fixtureEmployees ? window.__fixtureEmployees() : null"
  );
  if (!Array.isArray(employees) || employees.length === 0) {
    throw new CaptureError("夹具没有给出员工名单");
  }
  const rosterIds = employees.map((item) => item.id);
  const profile = employees.find((item) => item.id === id);
  if (!profile) {
    throw new CaptureError("员工名单里没有 " + id);
  }
  return {
    id: profile.id,
    displayName: profile.displayName,
    title: profile.title,
    rosterIds
  };
}

async function waitForReady(win) {
  const started = Date.now();
  for (;;) {
    const status = await readStatus(win);
    if (status && status.phase === "failed") {
      throw new CaptureError("夹具报告失败：" + (status.error ?? "未知原因"));
    }
    if (status && status.phase === "ready") {
      return status;
    }
    if (Date.now() - started > READY_TIMEOUT_MS) {
      throw new CaptureError(
        "夹具在 " + READY_TIMEOUT_MS + " 毫秒内没有就绪；最后状态：" + JSON.stringify(status)
      );
    }
    await sleep(200);
  }
}

/**
 * 真实点选：用页面自己的坐标和真实的鼠标事件点员工，
 * 再核对场景选中、面板激活身份、显示姓名、面板展开，以及点击前后的变化。
 */
async function clickEmployee(win, id) {
  const expected = await readExpectedEmployee(win, id);
  const before = {
    sceneSelected: (await readStatus(win)).selected,
    panel: await readPanel(win)
  };

  const point = await win.webContents.executeJavaScript(
    "window.__fixtureEmployeePoint ? window.__fixtureEmployeePoint(" + JSON.stringify(id) + ") : null"
  );
  if (!point) {
    throw new CaptureError("拿不到员工 " + id + " 的屏幕坐标");
  }
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  win.webContents.sendInputEvent({ type: "mouseMove", x, y });
  await sleep(150);
  win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
  await sleep(500);

  const after = {
    sceneSelected: (await readStatus(win)).selected,
    panel: await readPanel(win)
  };
  validateClick({ before, after, expected });
  return { x, y, expected, before, after };
}

async function captureShot(shot, options, outDir) {
  const trace = { startedAt: Date.now(), samples: [], events: [] };
  currentTrace = trace;
  const win = new BrowserWindow({
    width: shot.width,
    height: shot.height,
    useContentSize: true,
    // 默认隐藏窗口：不抢系统焦点，也不打断用户正在做的事；只有 --headed 才显示窗口。
    show: options.headed === true,
    backgroundColor: "#15120f",
    title: "乌贼研究院 · 视觉夹具",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  win.on("focus", () => recordFocusEvent("window-focus"));
  win.on("blur", () => recordFocusEvent("window-blur"));

  /** 在镜头生命周期的某个阶段采样一次焦点状态。 */
  const sampleFocus = (stage) => {
    trace.samples.push({
      stage,
      focused: win.isFocused(),
      appActive: app.isActive(),
      visible: win.isVisible()
    });
  };
  sampleFocus("创建窗口后");

  const pageErrors = [];
  const assetErrors = [];
  win.webContents.on("console-message", (event, ...rest) => {
    const text = rest.length > 0 ? rest.join(" ") : String(event && event.message ? event.message : event);
    const level = typeof rest[0] === "number" ? rest[0] : event && event.level;
    console.log("[页面] " + text);
    if (text.includes("[像素资源]")) {
      assetErrors.push(text);
    } else if (level === 3) {
      pageErrors.push(text);
    }
  });
  win.webContents.on("did-fail-load", (event, code, description) => {
    pageErrors.push("加载失败 " + code + " " + description);
    console.error("[加载失败] " + code + " " + description);
  });

  const started = Date.now();
  try {
    const url = options.base + (shot.query ? "?" + shot.query : "");
    await win.loadURL(url);
    sampleFocus("页面加载完成");
    const status = await waitForReady(win);
    sampleFocus("首次就绪");
    validateStatus(shot, status, "首次就绪");

    let click = null;
    if (shot.click) {
      click = await clickEmployee(win, shot.click);
      sampleFocus("点选后");
    }
    await sleep(500);

    // 点击和动画稳定之后状态可能已经变了：截图前重新完整校验一次。
    const finalStatus = await readStatus(win);
    sampleFocus("截图前");
    validateStatus(shot, finalStatus, "截图前");
    if (shot.click) {
      const after = { sceneSelected: finalStatus.selected, panel: await readPanel(win) };
      validateClick({ before: click.before, after, expected: click.expected });
      click.beforeCapture = after;
    }

    const bounds = win.getContentBounds();
    const focus = shot.clip ? validateCaptureRect(finalStatus.focus, bounds) : null;
    const image = focus
      ? await win.webContents.capturePage(focus)
      : await win.webContents.capturePage();

    // 截图过程中新冒出来的错误同样算失败。
    if (pageErrors.length > 0) {
      throw new CaptureError("页面报告了错误：" + pageErrors.join(" | "));
    }
    if (assetErrors.length > 0 && !options.allowAssetErrors) {
      throw new CaptureError("页面报告了像素资源错误：" + assetErrors.join(" | "));
    }

    // 截图之后状态必须仍然成立。
    const postStatus = await readStatus(win);
    validateStatus(shot, postStatus, "截图后");
    if (shot.click) {
      const after = { sceneSelected: postStatus.selected, panel: await readPanel(win) };
      validateClick({ before: click.before, after, expected: click.expected });
      click.afterCapture = after;
    }

    sampleFocus("截图后");
    const focused = win.isFocused();
    const appActive = app.isActive();
    validateFocus({ focused, appActive, headed: options.headed, trace });

    const size = image.getSize();
    const dpr = finalStatus.devicePixelRatio;
    const expectedSize = focus
      ? { width: Math.round(focus.width * dpr), height: Math.round(focus.height * dpr) }
      : { width: Math.round(bounds.width * dpr), height: Math.round(bounds.height * dpr) };
    validateImageSize(size, expectedSize, shot.name);

    const file = path.join(outDir, shot.name + ".png");
    fs.writeFileSync(file, image.toPNG());
    const record = {
      name: shot.name,
      file,
      requested: { width: shot.width, height: shot.height },
      contentSize: { width: bounds.width, height: bounds.height },
      imageSize: { width: size.width, height: size.height },
      devicePixelRatio: dpr,
      mode: options.headed === true ? "headed" : "hidden",
      focused,
      appActive,
      focusTrace: { samples: trace.samples, events: trace.events },
      assetErrors,
      clipped: Boolean(focus),
      clip: focus,
      status: finalStatus,
      click,
      seconds: Math.round((Date.now() - started) / 100) / 10
    };
    console.log(
      shot.name +
        " → " +
        file +
        "（" +
        size.width +
        "×" +
        size.height +
        "，设备像素比 " +
        dpr +
        "，状态 " +
        finalStatus.phase +
        "，窗口聚焦 " +
        focused +
        "，用时 " +
        record.seconds +
        " 秒）"
    );
    return record;
  } finally {
    sampleFocus("销毁前");
    currentTrace = null;
    win.destroy();
  }
}

/** 清掉本轮范围内的旧截图和旧清单：旧文件不能冒充本轮的结果。 */
function clearStale(outDir, shots) {
  const removed = [];
  const manifestPath = path.join(outDir, "manifest.json");
  if (fs.existsSync(manifestPath)) {
    fs.rmSync(manifestPath);
    removed.push("manifest.json");
  }
  for (const shot of shots) {
    const file = path.join(outDir, shot.name + ".png");
    if (fs.existsSync(file)) {
      fs.rmSync(file);
      removed.push(shot.name + ".png");
    }
  }
  return removed;
}

function writeManifest(outDir, options, payload) {
  const manifestPath = path.join(outDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        base: options.base,
        forcedScale: options.scale || null,
        mode: options.headed === true ? "headed" : "hidden",
        ...payload
      },
      null,
      2
    ) + "\n"
  );
  console.log("清单：" + manifestPath);
  return manifestPath;
}

async function main(options) {
  // 参数与镜头选择先做完：无效参数既不能动旧截图，也不能开窗口。
  const shots = selectShots(SHOTS, options.only);
  const outDir = path.resolve(process.cwd(), options.out);
  fs.mkdirSync(outDir, { recursive: true });

  const requested = shots.map((shot) => shot.name);
  const removed = clearStale(outDir, shots);
  if (removed.length > 0) {
    console.log("已清理本轮范围内的旧文件 " + removed.length + " 个：" + removed.join("、"));
  }

  console.log("本轮应执行 " + shots.length + " 个镜头：" + requested.join("、"));

  const records = [];
  const failures = [];
  for (const shot of shots) {
    let done = false;
    for (let attempt = 1; attempt <= ATTEMPTS && !done; attempt += 1) {
      // 上一个窗口刚销毁时立刻开新窗口容易加载失败，隔一秒更稳。
      await sleep(1000);
      try {
        records.push(await captureShot(shot, options, outDir));
        done = true;
      } catch (error) {
        console.error("镜头 " + shot.name + " 第 " + attempt + " 次失败：", error);
        if (attempt === ATTEMPTS) {
          failures.push({
            name: shot.name,
            message: error && error.message ? error.message : String(error)
          });
        }
      }
    }
  }

  const executed = records.map((record) => record.name);
  writeManifest(outDir, options, {
    requested,
    executed,
    shots: records,
    failures
  });
  console.log(
    "执行镜头数：" + executed.length + "（应执行 " + requested.length + "，失败 " + failures.length + "）"
  );

  if (failures.length > 0) {
    throw new CaptureError(
      "有 " + failures.length + " 个镜头失败：" + failures.map((item) => item.name + "：" + item.message).join("；")
    );
  }
}

// 参数在启动窗口之前就解析：出错时什么都不动，直接以非零码退出。
let cliOptions = null;
let cliError = null;
try {
  cliOptions = parseArgs(process.argv.slice(2));
} catch (error) {
  cliError = error;
}

if (cliOptions !== null && cliOptions.scale > 0) {
  app.commandLine.appendSwitch("force-device-scale-factor", String(cliOptions.scale));
}

// 退出码只在这里决定：全部成功 0，任何镜头最终失败或脚本出错都是非零。
app
  .whenReady()
  .then(async () => {
    if (cliError !== null) {
      throw cliError;
    }
    await main(cliOptions);
  })
  .then(
    () => app.exit(0),
    (error) => {
      console.error("截图失败：", error && error.message ? error.message : String(error));
      app.exit(1);
    }
  );
