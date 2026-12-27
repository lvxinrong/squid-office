// 截图工具纯逻辑的回归测试：不需要 Electron，用 node:test 直接跑。
// 用法：node src/renderer/src/scene/dev/__tests__/run-tests.mjs
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../capture-core.cjs");

const {
  parseArgs,
  selectShots,
  validateCaptureRect,
  validateClick,
  validateFocus,
  validateImageSize,
  validateStatus
} = core;

const SHOTS = [
  { name: "01-panorama", query: "panel=open" },
  { name: "02-layout", query: "panel=open&until=any-working" },
  { name: "07a-desk", query: "until=assistant-working", clip: true },
  { name: "11-twin", query: "until=any-working&twin=1" },
  { name: "probe-never", query: "until=never", probe: true }
];

function readyStatus(extra) {
  return {
    phase: "ready",
    assetsReady: true,
    worldSettled: true,
    sceneDrawn: true,
    conditionMet: null,
    error: null,
    focus: null,
    twin: null,
    selected: null,
    devicePixelRatio: 2,
    ...extra
  };
}

const ROSTER_IDS = ["assistant", "researcher", "reviewer"];
const PROFILES = {
  assistant: { name: "院长助理", title: "研究协调" },
  researcher: { name: "研发员", title: "实现与验证" },
  reviewer: { name: "审查员", title: "独立复查" }
};

/** 构造一份面板探针结果：activeIndex 是带 aria-current 的名册成员。 */
function panelWith(activeIndex, overrides) {
  const roster = ROSTER_IDS.map((id, index) => ({
    id: null,
    name: PROFILES[id].name,
    title: PROFILES[id].title,
    active: index === activeIndex
  }));
  const activeId = ROSTER_IDS[activeIndex];
  const activeName = activeId === undefined ? null : PROFILES[activeId].name;
  return {
    roster,
    activeCount: activeIndex >= 0 ? 1 : 0,
    activeIndex,
    contextName: activeName,
    messagesLabel: activeName === null ? null : "与" + activeName + "的对话",
    expanded: "true",
    collapsedClass: false,
    ...overrides
  };
}

const EXPECTED = {
  id: "reviewer",
  displayName: "审查员",
  title: "独立复查",
  rosterIds: ROSTER_IDS
};

/** 点击前：面板收起，停在助理上，场景没有选中任何人。 */
const BEFORE = {
  sceneSelected: null,
  panel: panelWith(0, { expanded: "false", collapsedClass: true })
};

const AFTER_OK = { sceneSelected: "reviewer", panel: panelWith(2) };

// ---- 参数解析 ----

test("参数：默认值", () => {
  const options = parseArgs([]);
  assert.equal(options.out, core.DEFAULT_OUT);
  assert.equal(options.base, core.DEFAULT_BASE);
  assert.deepEqual(options.only, []);
  assert.equal(options.scale, 0);
  assert.equal(options.allowAssetErrors, false);
  assert.equal(options.headed, false);
});

test("参数：完整取值", () => {
  const options = parseArgs([
    "--out",
    "node_modules/.cache/x",
    "--only",
    "01,07a",
    "--base",
    "http://127.0.0.1:5199/src/scene/dev/fixture.html",
    "--scale",
    "2",
    "--allow-asset-errors",
    "--headed"
  ]);
  assert.equal(options.out, "node_modules/.cache/x");
  assert.deepEqual(options.only, ["01", "07a"]);
  assert.equal(options.scale, 2);
  assert.equal(options.allowAssetErrors, true);
  assert.equal(options.headed, true);
});

test("参数：重复前缀只保留一次", () => {
  assert.deepEqual(parseArgs(["--only", "01,01,02"]).only, ["01", "02"]);
});

test("参数：缺失取值必须报错", () => {
  assert.throws(() => parseArgs(["--only"]), /--only 缺少取值/);
  assert.throws(() => parseArgs(["--out"]), /--out 缺少取值/);
  assert.throws(() => parseArgs(["--base"]), /--base 缺少取值/);
  assert.throws(() => parseArgs(["--scale"]), /--scale 缺少取值/);
  assert.throws(() => parseArgs(["--only", "--out", "x"]), /--only 缺少取值/);
});

test("参数：空值必须报错", () => {
  assert.throws(() => parseArgs(["--only", ""]), /--only 的取值不能为空/);
  assert.throws(() => parseArgs(["--out", "   "]), /--out 的取值不能为空/);
  assert.throws(() => parseArgs(["--base", ""]), /--base 的取值不能为空/);
});

test("参数：--only 里的空前缀必须报错", () => {
  assert.throws(() => parseArgs(["--only", "01,,02"]), /空的前缀/);
  assert.throws(() => parseArgs(["--only", ","]), /空的前缀/);
  assert.deepEqual(parseArgs(["--only", " 01 , 02 "]).only, ["01", "02"]);
});

test("参数：非法取值必须报错", () => {
  assert.throws(() => parseArgs(["--scale", "abc"]), /必须是正数/);
  assert.throws(() => parseArgs(["--scale", "0"]), /必须是正数/);
  assert.throws(() => parseArgs(["--scale", "-2"]), /必须是正数/);
  assert.throws(() => parseArgs(["--unknown"]), /不认识的参数/);
  assert.throws(() => parseArgs(["01"]), /不认识的参数/);
});

// ---- 镜头选择 ----

test("镜头：默认执行全部非探针镜头", () => {
  assert.deepEqual(
    selectShots(SHOTS, []).map((shot) => shot.name),
    ["01-panorama", "02-layout", "07a-desk", "11-twin"]
  );
});

test("镜头：有效前缀", () => {
  assert.deepEqual(
    selectShots(SHOTS, ["01"]).map((shot) => shot.name),
    ["01-panorama"]
  );
  assert.deepEqual(
    selectShots(SHOTS, ["01", "07a"]).map((shot) => shot.name),
    ["01-panorama", "07a-desk"]
  );
});

test("镜头：无效前缀整体失败并指出未匹配的前缀", () => {
  assert.throws(() => selectShots(SHOTS, ["nonexistent"]), /nonexistent/);
  assert.throws(() => selectShots(SHOTS, ["99-not-exist"]), /99-not-exist/);
});

test("镜头：混合前缀必须整体失败", () => {
  assert.throws(() => selectShots(SHOTS, ["01", "nonexistent"]), /nonexistent/);
});

test("镜头：重复或互相包含的前缀不重复执行", () => {
  assert.deepEqual(
    selectShots(SHOTS, ["01", "01"]).map((shot) => shot.name),
    ["01-panorama"]
  );
  assert.deepEqual(
    selectShots(SHOTS, ["07", "07a"]).map((shot) => shot.name),
    ["07a-desk"]
  );
});

test("镜头：探针必须显式选中", () => {
  assert.deepEqual(
    selectShots(SHOTS, ["probe"]).map((shot) => shot.name),
    ["probe-never"]
  );
});

// ---- 状态校验 ----

test("状态：ready 且各项成立时通过", () => {
  assert.doesNotThrow(() => validateStatus(SHOTS[0], readyStatus(), "首次就绪"));
});

test("状态：ready 后变成 failed 必须失败", () => {
  assert.throws(
    () => validateStatus(SHOTS[0], readyStatus({ phase: "failed" }), "截图前"),
    /截图前.*phase 期望 ready，实际 failed/
  );
});

test("状态：仍在 loading 必须失败", () => {
  assert.throws(
    () => validateStatus(SHOTS[0], readyStatus({ phase: "loading" }), "截图前"),
    /phase 期望 ready，实际 loading/
  );
});

test("状态：资源丢失必须失败", () => {
  assert.throws(
    () => validateStatus(SHOTS[0], readyStatus({ assetsReady: false }), "截图前"),
    /资源没有加载完成/
  );
});

test("状态：世界没停住或场景没绘制必须失败", () => {
  assert.throws(
    () => validateStatus(SHOTS[0], readyStatus({ worldSettled: false }), "截图前"),
    /世界没有停住/
  );
  assert.throws(
    () => validateStatus(SHOTS[0], readyStatus({ sceneDrawn: false }), "截图前"),
    /场景没有绘制/
  );
});

test("状态：目标状态失效必须失败", () => {
  assert.throws(
    () => validateStatus(SHOTS[1], readyStatus({ conditionMet: false }), "截图前"),
    /没有达到目标状态/
  );
  assert.throws(
    () => validateStatus(SHOTS[1], readyStatus({ conditionMet: null }), "截图前"),
    /没有达到目标状态/
  );
});

test("状态：取景框失效必须失败", () => {
  assert.throws(
    () => validateStatus(SHOTS[2], readyStatus({ focus: null }), "截图前"),
    /没有给出取景框/
  );
});

test("状态：夹具报错必须失败", () => {
  assert.throws(
    () => validateStatus(SHOTS[0], readyStatus({ error: "等待条件超时" }), "截图前"),
    /夹具报告错误/
  );
});

test("状态：双场景共享纹理验证", () => {
  assert.throws(() => validateStatus(SHOTS[3], readyStatus(), "截图前"), /共享纹理/);
  assert.throws(
    () =>
      validateStatus(
        SHOTS[3],
        readyStatus({
          twin: { twinTicksBeforeUnmount: 10, mainTicksBeforeUnmount: 20, mainTicksAfterUnmount: 20 }
        }),
        "截图前"
      ),
    /主场景停止绘制/
  );
  assert.doesNotThrow(() =>
    validateStatus(
      SHOTS[3],
      readyStatus({
        conditionMet: true,
        twin: { twinTicksBeforeUnmount: 10, mainTicksBeforeUnmount: 20, mainTicksAfterUnmount: 40 }
      }),
      "截图前"
    )
  );
});

test("状态：没有状态对象必须失败", () => {
  assert.throws(() => validateStatus(SHOTS[0], null, "截图前"), /没有给出状态/);
});

// ---- 点选校验 ----

test("点选：场景、面板身份、姓名、展开、状态变化都成立时通过", () => {
  assert.doesNotThrow(() => validateClick({ before: BEFORE, after: AFTER_OK, expected: EXPECTED }));
});

test("点选：场景正确但面板错误必须失败", () => {
  const after = { sceneSelected: "reviewer", panel: panelWith(0) };
  assert.throws(
    () => validateClick({ before: BEFORE, after, expected: EXPECTED }),
    /面板激活的员工期望 reviewer，实际 assistant/
  );
});

test("点选：面板未展开必须失败", () => {
  const after = {
    sceneSelected: "reviewer",
    panel: panelWith(2, { expanded: "false", collapsedClass: true })
  };
  assert.throws(() => validateClick({ before: BEFORE, after, expected: EXPECTED }), /面板没有展开/);
});

test("点选：选中错误员工必须失败", () => {
  const after = { sceneSelected: "researcher", panel: panelWith(2) };
  assert.throws(
    () => validateClick({ before: BEFORE, after, expected: EXPECTED }),
    /场景选中的员工期望 reviewer，实际 researcher/
  );
});

test("点选：点击无效必须失败", () => {
  assert.throws(
    () => validateClick({ before: BEFORE, after: { ...BEFORE }, expected: EXPECTED }),
    /场景选中的员工期望 reviewer，实际 null/
  );
  // 场景状态被伪造改成期望值、面板没动，同样要判失败。
  const forged = { sceneSelected: "reviewer", panel: BEFORE.panel };
  assert.throws(
    () => validateClick({ before: BEFORE, after: forged, expected: EXPECTED }),
    /面板激活的员工期望 reviewer/
  );
});

test("点选：点击前已经是期望状态必须失败", () => {
  const before = { sceneSelected: "reviewer", panel: panelWith(2) };
  assert.throws(
    () => validateClick({ before, after: AFTER_OK, expected: EXPECTED }),
    /点击前场景已经选中 reviewer/
  );
});

test("点选：面板显示的姓名或职位不符必须失败", () => {
  const roster = panelWith(2).roster.map((entry, index) =>
    index === 2 ? { ...entry, name: "院长助理" } : entry
  );
  assert.throws(
    () =>
      validateClick({
        before: BEFORE,
        after: { sceneSelected: "reviewer", panel: panelWith(2, { roster }) },
        expected: EXPECTED
      }),
    /面板显示的姓名期望 审查员，实际 院长助理/
  );
});

test("点选：名册带 data-employee-id 时以它为准", () => {
  const roster = panelWith(2).roster.map((entry, index) =>
    index === 2 ? { ...entry, id: "assistant" } : { ...entry, id: ROSTER_IDS[index] }
  );
  assert.throws(
    () =>
      validateClick({
        before: BEFORE,
        after: { sceneSelected: "reviewer", panel: panelWith(2, { roster }) },
        expected: EXPECTED
      }),
    /名册第 3 位期望 reviewer，实际 assistant/
  );
});

test("点选：名册里有多个激活成员必须失败", () => {
  const panel = panelWith(2, { activeCount: 2 });
  assert.throws(
    () => validateClick({ before: BEFORE, after: { sceneSelected: "reviewer", panel }, expected: EXPECTED }),
    /期望恰好 1 个/
  );
});

// ---- 取景框、截图尺寸与焦点 ----

test("取景框：正常取景框原样返回", () => {
  const rect = validateCaptureRect({ x: 10, y: 20, width: 100, height: 50 }, { width: 1440, height: 900 });
  assert.deepEqual(rect, { x: 10, y: 20, width: 100, height: 50 });
});

test("取景框：越界、宽高为零、非有限数都必须失败", () => {
  const bounds = { width: 1440, height: 900 };
  assert.throws(
    () => validateCaptureRect({ x: 1400, y: 20, width: 100, height: 50 }, bounds),
    /超出窗口内容区/
  );
  assert.throws(
    () => validateCaptureRect({ x: 10, y: 20, width: 0, height: 50 }, bounds),
    /宽高必须为正/
  );
  assert.throws(
    () => validateCaptureRect({ x: -5, y: 20, width: 100, height: 50 }, bounds),
    /超出窗口内容区/
  );
  assert.throws(
    () => validateCaptureRect({ x: Number.NaN, y: 20, width: 100, height: 50 }, bounds),
    /不是有限数/
  );
  assert.throws(() => validateCaptureRect(null, bounds), /没有给出取景框/);
});

test("截图尺寸：与期望一致才通过", () => {
  assert.doesNotThrow(() => validateImageSize({ width: 2880, height: 1800 }, { width: 2880, height: 1800 }, "镜头"));
  assert.throws(
    () => validateImageSize({ width: 1440, height: 900 }, { width: 2880, height: 1800 }, "镜头"),
    /截图尺寸期望 2880×1800/
  );
  assert.throws(() => validateImageSize({ width: 0, height: 0 }, { width: 10, height: 10 }, "镜头"), /尺寸无效/);
});

test("焦点：默认模式不得抢焦点，--headed 不校验", () => {
  assert.doesNotThrow(() => validateFocus({ focused: false, appActive: false, headed: false }));
  assert.throws(
    () => validateFocus({ focused: true, appActive: false, headed: false }),
    /不得抢占焦点/
  );
  assert.throws(
    () => validateFocus({ focused: false, appActive: true, headed: false }),
    /不得抢占焦点/
  );
  assert.doesNotThrow(() => validateFocus({ focused: true, appActive: true, headed: true }));
});

/** 一条干净的焦点轨迹：全程没聚焦，也没有焦点事件。 */
function cleanTrace() {
  return {
    samples: [
      { stage: "创建窗口后", focused: false, appActive: false, visible: false },
      { stage: "页面加载完成", focused: false, appActive: false, visible: false },
      { stage: "首次就绪", focused: false, appActive: false, visible: false },
      { stage: "截图前", focused: false, appActive: false, visible: false },
      { stage: "截图后", focused: false, appActive: false, visible: false }
    ],
    events: [{ type: "window-blur", atMs: 12 }]
  };
}

test("焦点轨迹：全程未聚焦且没有焦点事件时通过", () => {
  assert.doesNotThrow(() =>
    validateFocus({ focused: false, appActive: false, headed: false, trace: cleanTrace() })
  );
});

test("焦点轨迹：某个阶段采样到聚焦必须失败，并指出阶段", () => {
  const trace = cleanTrace();
  trace.samples[1] = { stage: "页面加载完成", focused: true, appActive: false, visible: false };
  assert.throws(
    () => validateFocus({ focused: false, appActive: false, headed: false, trace }),
    /阶段「页面加载完成」窗口聚焦=true/
  );
});

test("焦点轨迹：启动过程中应用在前台也必须失败", () => {
  const trace = cleanTrace();
  trace.samples[0] = { stage: "创建窗口后", focused: false, appActive: true, visible: false };
  assert.throws(
    () => validateFocus({ focused: false, appActive: false, headed: false, trace }),
    /阶段「创建窗口后」.*应用在前台=true/
  );
});

test("焦点轨迹：窗口 focus 事件必须失败", () => {
  const trace = cleanTrace();
  trace.events.push({ type: "window-focus", atMs: 480 });
  assert.throws(
    () => validateFocus({ focused: false, appActive: false, headed: false, trace }),
    /窗口收到 focus 事件（\+480 毫秒）/
  );
});

test("焦点轨迹：应用 browser-window-focus 与 activate 事件必须失败", () => {
  const focusTrace = cleanTrace();
  focusTrace.events.push({ type: "app-focus", atMs: 30 });
  assert.throws(
    () => validateFocus({ focused: false, appActive: false, headed: false, trace: focusTrace }),
    /browser-window-focus/
  );

  const activateTrace = cleanTrace();
  activateTrace.events.push({ type: "app-activate", atMs: 5 });
  assert.throws(
    () => validateFocus({ focused: false, appActive: false, headed: false, trace: activateTrace }),
    /activate 事件/
  );
});

test("焦点轨迹：--headed 不校验轨迹", () => {
  const trace = cleanTrace();
  trace.events.push({ type: "window-focus", atMs: 1 });
  trace.samples[0] = { stage: "创建窗口后", focused: true, appActive: true, visible: true };
  assert.doesNotThrow(() =>
    validateFocus({ focused: true, appActive: true, headed: true, trace })
  );
});
