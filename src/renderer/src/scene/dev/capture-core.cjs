// 截图验收脚本里不依赖 Electron 的纯逻辑：参数解析、镜头选择、状态校验、
// 点选后的面板身份校验、取景框与截图尺寸校验、焦点校验。
//
// capture.cjs 只负责开窗口、点选和截图；这里的东西可以脱离 Electron 直接做单元测试
// （见 dev/__tests__/capture-core.test.cjs）。
"use strict";

const DEFAULT_BASE = "http://127.0.0.1:5199/src/scene/dev/fixture.html";
const DEFAULT_OUT = "node_modules/.cache/squid-scene-shots";

/** 需要取值的参数。 */
const VALUE_OPTIONS = ["--out", "--only", "--base", "--scale"];
/** 不需要取值的开关。 */
const FLAG_OPTIONS = ["--allow-asset-errors", "--headed"];

class CaptureError extends Error {
  constructor(message) {
    super(message);
    this.name = "CaptureError";
  }
}

function fail(message) {
  throw new CaptureError(message);
}

function readValue(argv, index, name) {
  const value = argv[index + 1];
  if (value === undefined) {
    fail("参数 " + name + " 缺少取值");
  }
  if (VALUE_OPTIONS.includes(value) || FLAG_OPTIONS.includes(value)) {
    fail("参数 " + name + " 缺少取值（下一个参数是 " + value + "）");
  }
  if (value.trim() === "") {
    fail("参数 " + name + " 的取值不能为空");
  }
  return value;
}

/** --only 的取值：逗号分隔的前缀，去掉重复，保留第一次出现的顺序。 */
function parseOnly(raw) {
  const prefixes = raw.split(",").map((item) => item.trim());
  if (prefixes.some((item) => item.length === 0)) {
    fail("参数 --only 的取值里有空的前缀：" + raw);
  }
  return [...new Set(prefixes)];
}

/**
 * 解析命令行参数。任何缺失、空值或非法取值都直接报错，不做静默兜底。
 * 返回的 only 已经去重；默认不显示窗口（headed 为假）。
 */
function parseArgs(argv) {
  if (!Array.isArray(argv)) {
    fail("参数列表无效");
  }
  const options = {
    out: DEFAULT_OUT,
    only: [],
    base: DEFAULT_BASE,
    scale: 0,
    allowAssetErrors: false,
    headed: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (typeof arg !== "string" || arg.trim() === "") {
      fail("参数无效：" + String(arg));
    }
    if (arg === "--out") {
      options.out = readValue(argv, index, arg);
      index += 1;
    } else if (arg === "--only") {
      options.only = parseOnly(readValue(argv, index, arg));
      index += 1;
    } else if (arg === "--base") {
      options.base = readValue(argv, index, arg);
      index += 1;
    } else if (arg === "--scale") {
      const raw = readValue(argv, index, arg);
      const scale = Number(raw);
      if (!Number.isFinite(scale) || scale <= 0) {
        fail("参数 --scale 的取值必须是正数：" + raw);
      }
      options.scale = scale;
      index += 1;
    } else if (arg === "--allow-asset-errors") {
      options.allowAssetErrors = true;
    } else if (arg === "--headed") {
      options.headed = true;
    } else {
      fail("不认识的参数：" + arg);
    }
  }
  return options;
}

/**
 * 选镜头：默认跑全部非探针镜头；--only 按前缀选，探针也要显式选中才会执行。
 * 每一个显式前缀都必须至少匹配一个镜头，只要有前缀没匹配就整体失败；
 * 重复或互相包含的前缀不会让同一个镜头执行两次。
 */
function selectShots(shots, only) {
  if (!Array.isArray(shots)) {
    fail("镜头表无效");
  }
  if (!Array.isArray(only) || only.length === 0) {
    return shots.filter((shot) => shot.probe !== true);
  }
  const matched = new Set();
  const unmatched = [];
  for (const prefix of only) {
    const hits = shots.filter((shot) => shot.name.startsWith(prefix));
    if (hits.length === 0) {
      unmatched.push(prefix);
      continue;
    }
    for (const shot of hits) {
      matched.add(shot.name);
    }
  }
  if (unmatched.length > 0) {
    fail(
      "这些前缀没有匹配到任何镜头：" +
        unmatched.join("、") +
        "；可用镜头：" +
        shots.map((shot) => shot.name).join("、")
    );
  }
  // 按镜头表顺序执行，和前缀的书写顺序无关。
  return shots.filter((shot) => matched.has(shot.name));
}

/**
 * 校验夹具状态。stage 用来标明是哪一次校验（首次就绪、截图前、截图后），
 * 任何一项不成立都抛错，错误信息里带期望值和实际值。
 */
function validateStatus(shot, status, stage) {
  if (status === null || typeof status !== "object") {
    fail(stage + "：夹具没有给出状态");
  }
  const problems = [];
  if (status.phase !== "ready") {
    problems.push("phase 期望 ready，实际 " + String(status.phase));
  }
  if (status.error !== null && status.error !== undefined) {
    problems.push("夹具报告错误：" + String(status.error));
  }
  if (status.assetsReady !== true) {
    problems.push("资源没有加载完成（assetsReady=" + String(status.assetsReady) + "）");
  }
  if (status.worldSettled !== true) {
    problems.push("世界没有停住（worldSettled=" + String(status.worldSettled) + "）");
  }
  if (status.sceneDrawn !== true) {
    problems.push("场景没有绘制（sceneDrawn=" + String(status.sceneDrawn) + "）");
  }
  const query = typeof shot.query === "string" ? shot.query : "";
  if (query.includes("until=") && status.conditionMet !== true) {
    problems.push("没有达到目标状态（conditionMet=" + String(status.conditionMet) + "）");
  }
  if (shot.clip === true && !status.focus) {
    problems.push("夹具没有给出取景框");
  }
  if (query.includes("twin=1")) {
    const twin = status.twin;
    if (!twin) {
      problems.push("没有双场景共享纹理的验证结果");
    } else {
      if (!(twin.twinTicksBeforeUnmount > 0)) {
        problems.push("第二个场景没有绘制过");
      }
      if (!(twin.mainTicksAfterUnmount > twin.mainTicksBeforeUnmount)) {
        problems.push("销毁另一个场景后主场景停止绘制");
      }
    }
  }
  if (problems.length > 0) {
    fail(stage + "：" + problems.join("；") + "；状态：" + JSON.stringify(status));
  }
}

/** 面板探针：读取名册、激活成员、标题区姓名、消息区标注和展开状态。 */
const PANEL_PROBE_SCRIPT = `(() => {
  const panel = document.querySelector(".conversation-panel");
  const toggle = document.querySelector(".conversation-panel__toggle");
  const buttons = Array.from(
    document.querySelectorAll(".conversation-panel__roster button")
  );
  const roster = buttons.map((button) => ({
    id: button.getAttribute("data-employee-id"),
    name: button.querySelector(".conversation-panel__member-name")?.textContent ?? null,
    title: button.querySelector(".conversation-panel__member-title")?.textContent ?? null,
    active: button.getAttribute("aria-current") === "true"
  }));
  const context = document.querySelector(".conversation-panel__context");
  const messages = document.querySelector(".conversation-panel__messages");
  return {
    roster,
    activeCount: roster.filter((item) => item.active).length,
    activeIndex: roster.findIndex((item) => item.active),
    contextName: context ? context.textContent : null,
    messagesLabel: messages ? messages.getAttribute("aria-label") : null,
    expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
    collapsedClass: panel ? panel.classList.contains("conversation-panel--collapsed") : true
  };
})()`;

/**
 * 面板里激活的员工 ID：优先用名册按钮上的 data-employee-id，
 * 没有这个属性时按名册顺序对照页面给出的员工名单（不靠 CSS 类名和中文文案猜）。
 */
function activeIdOf(panel, rosterIds) {
  if (!panel || !Array.isArray(panel.roster)) {
    return null;
  }
  if (panel.activeCount !== 1 || typeof panel.activeIndex !== "number" || panel.activeIndex < 0) {
    return null;
  }
  const entry = panel.roster[panel.activeIndex];
  if (!entry) {
    return null;
  }
  if (typeof entry.id === "string" && entry.id.length > 0) {
    return entry.id;
  }
  return rosterIds[panel.activeIndex] ?? null;
}

/**
 * 校验一次真实点选：
 *   1. 场景里选中的员工 ID；
 *   2. 面板里实际激活的员工身份；
 *   3. 面板实际显示的姓名与职位；
 *   4. 面板已经展开；
 *   5. 点击前后确实发生了预期的状态变化。
 * expected 来自页面给出的员工名单（id、显示名、职位、名册顺序）。
 */
function validateClick({ before, after, expected }) {
  const label = "点选 " + expected.id;
  if (!after || typeof after !== "object") {
    fail(label + "：点击后没有读到状态");
  }
  const panel = after.panel;
  if (!panel || !Array.isArray(panel.roster)) {
    fail(label + "：页面里没有对话面板名册");
  }

  if (after.sceneSelected !== expected.id) {
    fail(
      label +
        "：场景选中的员工期望 " +
        expected.id +
        "，实际 " +
        String(after.sceneSelected)
    );
  }

  if (panel.roster.length !== expected.rosterIds.length) {
    fail(
      label +
        "：名册有 " +
        panel.roster.length +
        " 位员工，期望 " +
        expected.rosterIds.length +
        " 位"
    );
  }
  for (let index = 0; index < panel.roster.length; index += 1) {
    const entry = panel.roster[index];
    const id = expected.rosterIds[index];
    if (entry.id !== null && entry.id !== undefined && entry.id !== id) {
      fail(
        label + "：名册第 " + (index + 1) + " 位期望 " + id + "，实际 " + String(entry.id)
      );
    }
  }

  if (panel.activeCount !== 1) {
    fail(
      label +
        "：面板里带 aria-current 的成员有 " +
        String(panel.activeCount) +
        " 个，期望恰好 1 个"
    );
  }
  const activeIndex = panel.activeIndex;
  const active = panel.roster[activeIndex];
  if (!active) {
    fail(label + "：名册里没有第 " + String(activeIndex + 1) + " 位成员");
  }
  const activeId = activeIdOf(panel, expected.rosterIds);
  if (activeId !== expected.id) {
    fail(
      label +
        "：面板激活的员工期望 " +
        expected.id +
        "，实际 " +
        String(activeId) +
        "（名册第 " +
        String(activeIndex + 1) +
        " 位）"
    );
  }

  if (active.name !== expected.displayName) {
    fail(
      label +
        "：面板显示的姓名期望 " +
        expected.displayName +
        "，实际 " +
        String(active.name)
    );
  }
  if (active.title !== expected.title) {
    fail(
      label + "：面板显示的职位期望 " + expected.title + "，实际 " + String(active.title)
    );
  }
  if (panel.contextName !== expected.displayName) {
    fail(
      label +
        "：面板标题区显示的姓名期望 " +
        expected.displayName +
        "，实际 " +
        String(panel.contextName)
    );
  }
  if (typeof panel.messagesLabel === "string" && !panel.messagesLabel.includes(expected.displayName)) {
    fail(
      label +
        "：消息区标注的对话对象期望包含 " +
        expected.displayName +
        "，实际 " +
        panel.messagesLabel
    );
  }

  if (panel.expanded !== "true" || panel.collapsedClass !== false) {
    fail(
      label +
        "：面板没有展开（aria-expanded=" +
        String(panel.expanded) +
        "，collapsed 类=" +
        String(panel.collapsedClass) +
        "）"
    );
  }

  if (!before || typeof before !== "object") {
    fail(label + "：没有点击前的状态，无法确认变化");
  }
  const beforeActiveId = activeIdOf(before.panel, expected.rosterIds);
  if (before.sceneSelected === expected.id) {
    fail(label + "：点击前场景已经选中 " + expected.id + "，无法证明点选生效");
  }
  if (beforeActiveId === expected.id && before.panel && before.panel.expanded === "true") {
    fail(label + "：点击前面板已经停在 " + expected.id + " 且已展开，无法证明点选生效");
  }
  if (before.sceneSelected === after.sceneSelected && beforeActiveId === activeId) {
    fail(label + "：点击前后场景选中与面板激活都没有变化");
  }
}

/** 校验取景框：必须是有限数、宽高为正、并且整个落在窗口内容区里。 */
function validateCaptureRect(rect, bounds) {
  if (rect === null || typeof rect !== "object") {
    fail("夹具没有给出取景框");
  }
  for (const key of ["x", "y", "width", "height"]) {
    if (!Number.isFinite(rect[key])) {
      fail("取景框的 " + key + " 不是有限数：" + String(rect[key]));
    }
  }
  const rounded = {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  };
  if (rounded.width <= 0 || rounded.height <= 0) {
    fail("取景框宽高必须为正：" + rounded.width + "×" + rounded.height);
  }
  if (
    rounded.x < 0 ||
    rounded.y < 0 ||
    rounded.x + rounded.width > bounds.width ||
    rounded.y + rounded.height > bounds.height
  ) {
    fail(
      "取景框超出窗口内容区：取景框 " +
        JSON.stringify(rounded) +
        "，内容区 " +
        bounds.width +
        "×" +
        bounds.height
    );
  }
  return rounded;
}

/** 校验截图尺寸：必须和期望的像素尺寸一致（允许 1 像素的取整误差）。 */
function validateImageSize(size, expected, label) {
  if (
    !size ||
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  ) {
    fail(label + "：截图尺寸无效：" + JSON.stringify(size));
  }
  if (Math.abs(size.width - expected.width) > 1 || Math.abs(size.height - expected.height) > 1) {
    fail(
      label +
        "：截图尺寸期望 " +
        expected.width +
        "×" +
        expected.height +
        "，实际 " +
        size.width +
        "×" +
        size.height
    );
  }
}

/**
 * 默认（隐藏窗口）模式不得抢占焦点；--headed 调试模式不做这个校验。
 *
 * 只看截图后的一个采样点不够：窗口可能在启动或加载过程中短暂获得过焦点。
 * trace 记录整个镜头生命周期：各阶段的采样点，以及窗口与应用的焦点事件。
 * 任何阶段采样到聚焦、或者出现过 focus / activate 事件，都算抢焦点。
 */
function validateFocus({ focused, appActive, headed, trace }) {
  if (headed === true) {
    return;
  }
  const problems = [];
  if (focused === true || appActive === true) {
    problems.push(
      "截图后窗口聚焦=" + String(focused) + "，应用在前台=" + String(appActive)
    );
  }
  if (trace && typeof trace === "object") {
    const samples = Array.isArray(trace.samples) ? trace.samples : [];
    for (const sample of samples) {
      if (sample && (sample.focused === true || sample.appActive === true)) {
        problems.push(
          "阶段「" +
            String(sample.stage) +
            "」窗口聚焦=" +
            String(sample.focused) +
            "，应用在前台=" +
            String(sample.appActive)
        );
      }
    }
    const events = Array.isArray(trace.events) ? trace.events : [];
    for (const event of events) {
      if (!event) {
        continue;
      }
      if (event.type === "window-focus") {
        problems.push("窗口收到 focus 事件（+" + String(event.atMs) + " 毫秒）");
      } else if (event.type === "app-focus") {
        problems.push("应用收到 browser-window-focus 事件（+" + String(event.atMs) + " 毫秒）");
      } else if (event.type === "app-activate") {
        problems.push("应用收到 activate 事件（+" + String(event.atMs) + " 毫秒）");
      }
    }
  }
  if (problems.length > 0) {
    fail("默认截图模式不得抢占焦点：" + problems.join("；"));
  }
}

module.exports = {
  CaptureError,
  DEFAULT_BASE,
  DEFAULT_OUT,
  PANEL_PROBE_SCRIPT,
  activeIdOf,
  parseArgs,
  selectShots,
  validateCaptureRect,
  validateClick,
  validateFocus,
  validateImageSize,
  validateStatus
};

/** 焦点轨迹里算作"抢焦点"的事件类型（导出给测试和截图脚本共用）。 */
module.exports.FOCUS_EVENT_TYPES = ["window-focus", "app-focus", "app-activate"];
