// 视觉开发夹具：把世界模拟、像素场景、状态栏和对话面板按正式结构装在一起，
// 供截图和目视检查使用。App.tsx 由技术负责人总装，这里不改动它。
//
// 查询参数：
//   seed=<数字>            世界随机种子（默认 7）
//   panel=open|collapsed   对话面板初始状态
//   select=assistant|researcher|reviewer|none   初始选中的员工
//   until=<条件>           启动世界，满足条件后停住（见 CONDITIONS）
//   run=<毫秒>             启动世界，运行指定时间后停住
//   zoom=<倍数>&focus=cat|assistant|researcher|reviewer|<家具 id 或精灵键>
//                          把舞台放大并把镜头对准目标（局部特写）
//   chat=long|short|none   在输入框里真实输入一条消息并发送
//   failafter=<毫秒>       探针用：就绪之后把状态改成 failed（验证截图前必须重新校验）
//   panelpin=<员工>        探针用：把对话面板钉在某个员工上（验证面板身份不符必须判失败）
//   clock=manual           手动时钟回放：世界按固定起点、每步 100 毫秒推进到条件满足，
//                          不依赖真实时间，结果可重复（猫趴键盘的工位证据用它）
//
// 就绪状态通过 window.__fixtureStatus() 暴露：资源加载完成、世界状态满足、场景绘制完成
// 是三件不同的事，截图脚本必须分别确认，超时或没达到目标状态一律算失败。

import { StrictMode, useEffect, useState, useSyncExternalStore } from "react";
import type { OfficeSceneFactory } from "../../contracts";
import { createRoot } from "react-dom/client";
import type { EmployeeId, WorldSnapshot } from "../../../../shared/world";
import { EMPLOYEE_IDS } from "../../../../shared/world";
import { ConversationPanel } from "../../components/ConversationPanel";
import { OfficeStage } from "../../components/OfficeStage";
import { StatusBar } from "../../components/StatusBar";
import "../../styles/index.css";
import { createDemoWorld } from "../../world/createDemoWorld";
import { EMPLOYEE_PROFILES, OFFICE_MAP, WORKSTATIONS } from "../../world/layout";
import { createManualScheduler, type ManualScheduler } from "../../world/scheduler";
import { createWorldSimulation } from "../../world/simulation";
import { sceneAtlas } from "../assets";
import { fitCamera } from "../camera";
import { createOfficeScene } from "../createOfficeScene";
import { TILE_UNITS, seatAnchor } from "../placement";
import { project } from "../project";
import { placementsOf, roomBounds } from "../room";

interface FixtureStatus {
  /** loading：还没走完流程；ready：三类就绪都满足；failed：超时或出错。 */
  readonly phase: "loading" | "ready" | "failed";
  /** 资源加载完成：场景工厂已经返回。 */
  readonly assetsReady: boolean;
  /** 世界已经停住。 */
  readonly worldSettled: boolean;
  /** until 条件是否满足；没有请求 until 时为 null。 */
  readonly conditionMet: boolean | null;
  /** 场景绘制完成：画布存在，并且场景至少被 tick 过一次。 */
  readonly sceneDrawn: boolean;
  readonly ticks: number;
  readonly ticksByScene: Readonly<Record<string, number>>;
  /** 双场景共享纹理验证：销毁其中一个场景后，另一个场景是否还在正常绘制。 */
  readonly twin: {
    readonly twinTicksBeforeUnmount: number;
    readonly mainTicksBeforeUnmount: number;
    readonly mainTicksAfterUnmount: number;
  } | null;
  readonly selected: EmployeeId | null;
  readonly viewport: { readonly width: number; readonly height: number } | null;
  readonly devicePixelRatio: number;
  /** 局部特写的取景框（窗口坐标）。 */
  readonly focus: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  readonly error: string | null;
}

declare global {
  interface Window {
    __fixtureStatus?: () => FixtureStatus;
    __fixtureStage?: unknown;
    __fixtureEmployeePoint?: (id: EmployeeId) => { x: number; y: number } | null;
    __fixtureEmployees?: () => readonly { id: EmployeeId; displayName: string; title: string }[];
    __fixtureStepAnimation?: (ms: number) => void;
  }
}

const MAX_WAIT_MS = 120_000;
/** 夹具里的固定时间，只为了让截图稳定。 */
const FIXTURE_NOW = new Date(2026, 11, 25, 10, 24, 0);
/** 局部特写时目标四周留的边（CSS 像素）。 */
const FOCUS_MARGIN = 20;

const CHAT_TEXT: Readonly<Record<string, string>> = {
  long:
    "我想在办公室的墙上加一只本地时间的挂钟：位置先定在白板和门之间，时间来源用系统时间，每分钟刷新一次就够。做完之后请让研发员自己跑一遍测试，再让审查员独立复查一遍，把复现步骤和结论都留在这段对话里。我先不批准升级，等我看过预览再说。",
  short: "审查员说键盘快捷键那条路径还是复现不了，你这边能确认一下基准版本吗？"
};

function isSeatedWorking(snapshot: WorldSnapshot, id: EmployeeId): boolean {
  const employee = snapshot.employees[id];
  const seat = WORKSTATIONS[id].seat;
  return (
    employee.activity === "working" &&
    employee.tile.x === seat.x &&
    employee.tile.y === seat.y
  );
}

/** 坐在工位上等确认：用来截"等待状态"的姿态。 */
function isSeatedWaiting(snapshot: WorldSnapshot, id: EmployeeId): boolean {
  const employee = snapshot.employees[id];
  const seat = WORKSTATIONS[id].seat;
  return (
    employee.activity === "waiting" &&
    employee.tile.x === seat.x &&
    employee.tile.y === seat.y
  );
}

/** 猫趴在谁的键盘上：键盘格与猫所在格子一致的那个工位。 */
function keyboardOwner(snapshot: WorldSnapshot): EmployeeId | null {
  if (snapshot.cat.state !== "sitting-on-keyboard") {
    return null;
  }
  for (const id of EMPLOYEE_IDS) {
    const keyboard = WORKSTATIONS[id].keyboard;
    if (snapshot.cat.tile.x === keyboard.x && snapshot.cat.tile.y === keyboard.y) {
      return id;
    }
  }
  return null;
}

/** 员工是否坐在自己的工位上。 */
function isAtSeat(snapshot: WorldSnapshot, id: EmployeeId): boolean {
  const seat = WORKSTATIONS[id].seat;
  const employee = snapshot.employees[id];
  return employee.activity !== "walking" && employee.tile.x === seat.x && employee.tile.y === seat.y;
}

/** 三个工位各两个条件：猫趴在这张键盘上时，员工在座 / 员工不在座。 */
const CAT_KEYBOARD_CONDITIONS: Readonly<Record<string, (snapshot: WorldSnapshot) => boolean>> =
  Object.fromEntries(
    EMPLOYEE_IDS.flatMap((id) => [
      ["cat-keyboard-" + id, (snapshot: WorldSnapshot) => keyboardOwner(snapshot) === id && isAtSeat(snapshot, id)],
      ["cat-keyboard-" + id + "-away", (snapshot: WorldSnapshot) => keyboardOwner(snapshot) === id && !isAtSeat(snapshot, id)]
    ])
  );

const CONDITIONS: Readonly<Record<string, (snapshot: WorldSnapshot) => boolean>> = {
  "assistant-working": (snapshot) => isSeatedWorking(snapshot, "assistant"),
  "researcher-working": (snapshot) => isSeatedWorking(snapshot, "researcher"),
  "reviewer-working": (snapshot) => isSeatedWorking(snapshot, "reviewer"),
  "assistant-waiting": (snapshot) => isSeatedWaiting(snapshot, "assistant"),
  "researcher-waiting": (snapshot) => isSeatedWaiting(snapshot, "researcher"),
  "reviewer-waiting": (snapshot) => isSeatedWaiting(snapshot, "reviewer"),
  "any-working": (snapshot) => EMPLOYEE_IDS.some((id) => isSeatedWorking(snapshot, id)),
  "all-working": (snapshot) => EMPLOYEE_IDS.every((id) => isSeatedWorking(snapshot, id)),
  "cat-eating": (snapshot) => snapshot.cat.state === "eating",
  "cat-sleeping": (snapshot) => snapshot.cat.state === "sleeping",
  "cat-keyboard": (snapshot) => snapshot.cat.state === "sitting-on-keyboard",
  "cat-ignoring": (snapshot) => snapshot.cat.state === "ignoring-everyone",
  "cat-knocking": (snapshot) => snapshot.cat.state === "knocking-things-over",
  "cat-watching": (snapshot) => snapshot.cat.state === "watching-agents",
  ...CAT_KEYBOARD_CONDITIONS,
  // 探针用：永远不满足，用来验证"条件超时必须判失败"。
  never: () => false
};

function readParams(): {
  seed: number;
  collapsed: boolean;
  selected: EmployeeId | null;
  until: string;
  runMs: number;
  zoom: number;
  focus: string;
  chat: string;
  twin: boolean;
  /** 等待条件的上限（毫秒）；探针镜头用它把超时压到几秒。 */
  maxWaitMs: number;
  /** 冻结动画：场景不再推进时间，停在当前帧。 */
  animFreeze: boolean;
  /** 冻结之后把动画再推进的毫秒数；用来精确落到指定的帧。 */
  animStepMs: number;
  /**
   * 探针用：流程走完（状态变 ready）之后过多少毫秒把状态改成 failed。
   * 用来验证"截图前必须重新校验最终状态"；正式镜头不带这个参数。
   */
  failAfterMs: number;
  /**
   * 探针用：把对话面板钉在某个员工上，场景选中别人时面板也不跟着变。
   * 用来验证"场景选对但面板显示别人必须判失败"；正式镜头不带这个参数。
   */
  pinPanel: EmployeeId | null;
  /** 手动时钟回放：世界按固定起点推进，不依赖真实时间。 */
  manualClock: boolean;
} {
  const params = new URLSearchParams(window.location.search);
  const seed = Number(params.get("seed") ?? "7");
  const select = params.get("select") ?? "assistant";
  const selected = (EMPLOYEE_IDS as readonly string[]).includes(select)
    ? (select as EmployeeId)
    : null;
  const pin = params.get("panelpin") ?? "";
  return {
    seed: Number.isFinite(seed) ? seed : 7,
    collapsed: params.get("panel") === "collapsed",
    selected,
    until: params.get("until") ?? "",
    runMs: Number(params.get("run") ?? "0") || 0,
    zoom: Number(params.get("zoom") ?? "0") || 0,
    focus: params.get("focus") ?? "cat",
    chat: params.get("chat") ?? "none",
    twin: params.get("twin") === "1",
    maxWaitMs: Number(params.get("maxwait") ?? "") || MAX_WAIT_MS,
    animFreeze: params.get("animfreeze") === "1",
    animStepMs: Number(params.get("animstep") ?? "") || 0,
    failAfterMs: Number(params.get("failafter") ?? "") || 0,
    pinPanel: (EMPLOYEE_IDS as readonly string[]).includes(pin) ? (pin as EmployeeId) : null,
    manualClock: params.get("clock") === "manual"
  };
}

const PARAMS = readParams();

/** 手动时钟的起点（毫秒）：固定值，回放结果才可重复。 */
const MANUAL_CLOCK_START = 1700000000000;
/** 手动时钟的世界 → 它的调度器。 */
const manualClocks = new WeakMap<object, ManualScheduler>();
/** 手动时钟的世界 → 条件是否满足（StrictMode 第二次跑副作用时沿用第一次的结果）。 */
const manualResults = new WeakMap<object, boolean>();

const state = {
  assetsReady: false,
  worldSettled: false,
  conditionMet: null as boolean | null,
  flowDone: false,
  ticks: 0,
  selected: PARAMS.selected as EmployeeId | null,
  viewport: null as { width: number; height: number } | null,
  focus: null as { x: number; y: number; width: number; height: number } | null,
  ticksByScene: {} as Record<string, number>,
  twin: null as {
    twinTicksBeforeUnmount: number;
    mainTicksBeforeUnmount: number;
    mainTicksAfterUnmount: number;
  } | null,
  error: null as string | null
};

let latestSnapshot: WorldSnapshot | null = null;

function readStatus(): FixtureStatus {
  const canvas = document.querySelector<HTMLCanvasElement>(".office-stage canvas");
  const sceneDrawn =
    state.ticks > 0 && canvas !== null && canvas.width > 0 && canvas.height > 0;
  const ready =
    state.flowDone &&
    state.assetsReady &&
    state.worldSettled &&
    sceneDrawn &&
    state.conditionMet !== false;
  return {
    phase: state.error !== null ? "failed" : ready ? "ready" : "loading",
    assetsReady: state.assetsReady,
    worldSettled: state.worldSettled,
    conditionMet: state.conditionMet,
    sceneDrawn,
    ticks: state.ticks,
    ticksByScene: state.ticksByScene,
    twin: state.twin,
    selected: state.selected,
    viewport: state.viewport,
    devicePixelRatio: window.devicePixelRatio,
    focus: state.focus,
    error: state.error
  };
}

window.__fixtureStatus = readStatus;

/** 还活着的场景：冻结动画后用它把动画精确推进一段。 */
const liveScenes = new Set<{ tick(deltaMs: number): void }>();

/** 把所有场景的动画往前推一段（毫秒）。 */
window.__fixtureStepAnimation = (ms: number): void => {
  for (const scene of liveScenes) {
    scene.tick(ms);
  }
};

/** 包一层场景工厂：记录每个场景被 tick 的次数，方便确认它真的在画。 */
function makeSceneFactory(label: string): OfficeSceneFactory {
  return async (options) => {
    if (label === "main") {
      window.__fixtureStage = options.stage;
    }
    const scene = await createOfficeScene(options);
    state.assetsReady = true;
    liveScenes.add(scene);
    return {
      update(snapshot) {
        scene.update(snapshot);
      },
      setSelectedEmployee(employeeId) {
        scene.setSelectedEmployee(employeeId);
      },
      resize(viewport) {
        if (label === "main") {
          state.viewport = viewport;
        }
        scene.resize(viewport);
      },
      tick(deltaMs) {
        state.ticks += 1;
        state.ticksByScene[label] = (state.ticksByScene[label] ?? 0) + 1;
        // 冻结时时间增量为 0：动画停在当前帧，截图脚本要的是确定的一帧。
        scene.tick(PARAMS.animFreeze ? 0 : deltaMs);
      },
      destroy() {
        liveScenes.delete(scene);
        scene.destroy();
      }
    };
  };
}

interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

function unionBox(a: Box | null, b: Box): Box {
  if (a === null) {
    return b;
  }
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1)
  };
}

/** 取景目标的包围盒（美术像素）：猫、员工，或某件家具连同它的影子。 */
function focusBox(snapshot: WorldSnapshot, focus: string): Box | null {
  if (focus === "cat") {
    // 留出一点 surroundings：吃饭时猫会挪到碗边，取景框要把碗一起带上。
    const point = project(snapshot.cat.position.x, snapshot.cat.position.y);
    return { x0: point.x - 40, y0: point.y - 48, x1: point.x + 40, y1: point.y + 20 };
  }
  if ((EMPLOYEE_IDS as readonly string[]).includes(focus)) {
    const employee = snapshot.employees[focus as EmployeeId];
    const anchor = employeeAnchor(employee);
    const point = project(anchor.x, anchor.y);
    return { x0: point.x - 24, y0: point.y - 58, x1: point.x + 24, y1: point.y + 10 };
  }
  const atlas = sceneAtlas();
  const placement = placementsOf(snapshot.map, atlas).find(
    (item) => item.id === focus || item.spriteKey === focus || item.spriteKey.startsWith(focus + "-")
  );
  if (!placement) {
    return null;
  }
  const point = project(placement.x / TILE_UNITS, placement.y / TILE_UNITS);
  let box: Box | null = null;
  // 办公桌的特写要带上椅子和坐在上面的人。
  for (const id of EMPLOYEE_IDS) {
    const station = WORKSTATIONS[id];
    if (station.deskId !== focus) {
      continue;
    }
    const anchor = seatAnchor(station.seat);
    const seat = project(anchor.x, anchor.y);
    box = unionBox(box, { x0: seat.x - 24, y0: seat.y - 58, x1: seat.x + 24, y1: seat.y + 10 });
  }
  for (const key of [placement.spriteKey, placement.shadowKey]) {
    if (key === null) {
      continue;
    }
    const meta = atlas.sprites[key];
    if (!meta) {
      continue;
    }
    const origin = meta.origin ?? [meta.width / 2, meta.height];
    const left = placement.mirror ? -(meta.width - origin[0]) : -origin[0];
    box = unionBox(box, {
      x0: point.x + left,
      y0: point.y - origin[1],
      x1: point.x + left + meta.width,
      y1: point.y - origin[1] + meta.height
    });
  }
  return box;
}

/**
 * 局部特写：把舞台平移并放大，让目标包围盒居中。
 * 放大倍数取 1/dpr 的整数倍，画布像素才不会被拉成不等宽。
 */
function applyZoom(snapshot: WorldSnapshot): void {
  if (PARAMS.zoom <= 1) {
    return;
  }
  const host = document.querySelector<HTMLElement>(".office-stage");
  const parent = host?.parentElement ?? null;
  const box = focusBox(snapshot, PARAMS.focus);
  if (!host || !parent || !box) {
    state.error = "找不到取景目标：" + PARAMS.focus;
    return;
  }
  const camera = fitCamera(
    { width: host.clientWidth, height: host.clientHeight },
    roomBounds(OFFICE_MAP),
    window.devicePixelRatio
  );
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const boxWidth = (box.x1 - box.x0) * camera.scale;
  const boxHeight = (box.y1 - box.y0) * camera.scale;
  const limit = Math.min(
    (host.clientWidth - FOCUS_MARGIN * 2) / boxWidth,
    (host.clientHeight - FOCUS_MARGIN * 2) / boxHeight,
    PARAMS.zoom
  );
  const steps = Math.max(1, Math.floor(limit * dpr));
  const zoom = steps / dpr;
  const centerX = camera.x + camera.scale * ((box.x0 + box.x1) / 2);
  const centerY = camera.y + camera.scale * ((box.y0 + box.y1) / 2);
  const offsetX = host.clientWidth / 2 - zoom * centerX;
  const offsetY = host.clientHeight / 2 - zoom * centerY;
  host.style.transformOrigin = "0 0";
  host.style.transform =
    "translate(" + offsetX + "px, " + offsetY + "px) scale(" + zoom + ")";

  const area = parent.getBoundingClientRect();
  const left = area.left + offsetX + zoom * (camera.x + camera.scale * box.x0);
  const top = area.top + offsetY + zoom * (camera.y + camera.scale * box.y0);
  const right = left + zoom * boxWidth;
  const bottom = top + zoom * boxHeight;
  const x = Math.max(area.left, left - FOCUS_MARGIN);
  const y = Math.max(area.top, top - FOCUS_MARGIN);
  state.focus = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(Math.min(area.right, right + FOCUS_MARGIN) - x),
    height: Math.round(Math.min(area.bottom, bottom + FOCUS_MARGIN) - y)
  };
}

/** 员工的画面锚点（格）：落座时和收拢后的椅子一致。 */
function employeeAnchor(employee: {
  readonly id: EmployeeId;
  readonly activity: string;
  readonly tile: { readonly x: number; readonly y: number };
  readonly position: { readonly x: number; readonly y: number };
}): { readonly x: number; readonly y: number } {
  const station = WORKSTATIONS[employee.id];
  const seated =
    employee.activity !== "walking" &&
    employee.tile.x === station.seat.x &&
    employee.tile.y === station.seat.y;
  return seated ? seatAnchor(station.seat) : employee.position;
}

/** 员工身体中心的窗口坐标：截图脚本用真实鼠标事件点这里，验证点选交互。 */
window.__fixtureEmployeePoint = (id) => {
  const host = document.querySelector<HTMLElement>(".office-stage");
  if (!host || !latestSnapshot) {
    return null;
  }
  const employee = latestSnapshot.employees[id];
  if (!employee) {
    return null;
  }
  const rect = host.getBoundingClientRect();
  const camera = fitCamera(
    { width: host.clientWidth, height: host.clientHeight },
    roomBounds(OFFICE_MAP),
    window.devicePixelRatio
  );
  const anchor = employeeAnchor(employee);
  const point = project(anchor.x, anchor.y);
  return {
    x: rect.left + camera.x + camera.scale * point.x,
    y: rect.top + camera.y + camera.scale * (point.y - 24)
  };
};

/**
 * 员工的 ID、显示名、职位和名册顺序：截图脚本据此核对点选后的面板身份，
 * 不需要在脚本里写死中文文案。
 */
window.__fixtureEmployees = () =>
  EMPLOYEE_IDS.map((id) => {
    const employee = latestSnapshot?.employees[id];
    return {
      id,
      displayName: employee?.displayName ?? EMPLOYEE_PROFILES[id].displayName,
      title: employee?.title ?? EMPLOYEE_PROFILES[id].title
    };
  });

/** 真实地往输入框里打字并按回车，走的是面板自己的发送路径。 */
function typeAndSend(text: string): void {
  const input = document.querySelector<HTMLTextAreaElement>(".conversation-panel__input");
  if (!input) {
    return;
  }
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value"
  )?.set;
  setter?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  window.setTimeout(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );
  }, 60);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/** 等一帧。不用 requestAnimationFrame：窗口被遮挡时它会停摆，夹具就永远等不到结果。 */
function nextFrame(): Promise<void> {
  return wait(60);
}

function Fixture() {
  const [world] = useState(() => {
    if (!PARAMS.manualClock) {
      return createDemoWorld({ seed: PARAMS.seed });
    }
    const scheduler = createManualScheduler(MANUAL_CLOCK_START);
    const manual = createWorldSimulation({ seed: PARAMS.seed, scheduler });
    manualClocks.set(manual, scheduler);
    return manual;
  });
  const snapshot = useSyncExternalStore(world.subscribe, world.getSnapshot);
  const [selected, setSelected] = useState<EmployeeId | null>(PARAMS.selected);
  const [collapsed, setCollapsed] = useState(PARAMS.collapsed);
  const [settled, setSettled] = useState(false);
  const [twin, setTwin] = useState(PARAMS.twin);
  const [mainFactory] = useState(() => makeSceneFactory("main"));
  const [twinFactory] = useState(() => makeSceneFactory("twin"));

  latestSnapshot = snapshot;
  state.selected = selected;

  // 需要世界跑起来时：启动、等到条件满足（或超时）后停住。
  useEffect(() => {
    const condition = CONDITIONS[PARAMS.until];
    const needsWorld = condition !== undefined || PARAMS.runMs > 0;
    if (!needsWorld) {
      state.worldSettled = true;
      setSettled(true);
      return;
    }
    let finished = false;
    const finish = (met: boolean): void => {
      if (finished) {
        return;
      }
      finished = true;
      world.stop();
      if (condition !== undefined) {
        state.conditionMet = met;
        if (!met) {
          state.error = "等待条件 " + PARAMS.until + " 超时（" + PARAMS.maxWaitMs + " 毫秒）";
        }
      }
      state.worldSettled = true;
      setSettled(true);
    };
    world.start();
    const scheduler = manualClocks.get(world);
    const poll = window.setInterval(() => {
      if (finished) {
        return;
      }
      if (PARAMS.manualClock && scheduler !== undefined) {
        // 手动时钟：第一次轮询时把世界推进到条件满足（或到上限），不依赖真实时间。
        // 推进放在轮询里而不是在副作用里同步做：StrictMode 会先跑一遍再清理，
        // 第一遍的轮询会被清掉，实际推进发生在第二次启动之后，和实时路径的启动顺序一致。
        const stored = manualResults.get(world);
        if (stored !== undefined) {
          finish(stored);
          return;
        }
        let met = condition === undefined;
        const limit = condition !== undefined ? PARAMS.maxWaitMs : PARAMS.runMs;
        for (let elapsed = 100; elapsed <= limit; elapsed += 100) {
          scheduler.advance(100);
          if (condition?.(world.getSnapshot()) === true) {
            met = true;
            break;
          }
        }
        manualResults.set(world, met);
        finish(met);
        return;
      }
      if (condition?.(world.getSnapshot()) === true) {
        finish(true);
      }
    }, 100);
    const timeout = window.setTimeout(() => {
      finish(condition === undefined);
    }, PARAMS.maxWaitMs);
    const run = PARAMS.runMs > 0 ? window.setTimeout(() => finish(condition === undefined), PARAMS.runMs) : null;
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
      if (run !== null) {
        window.clearTimeout(run);
      }
      world.stop();
    };
  }, [world]);

  // 稳定之后：等场景资源就绪、放大、输入消息，最后把流程标记为走完。
  useEffect(() => {
    if (!settled) {
      return;
    }
    let cancelled = false;
    const run = async (): Promise<void> => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if (document.querySelector(".office-stage canvas")) {
          break;
        }
        await wait(50);
      }
      await wait(700);
      await nextFrame();
      await nextFrame();
      if (cancelled) {
        return;
      }
      applyZoom(world.getSnapshot());
      await nextFrame();
      await nextFrame();
      const text = CHAT_TEXT[PARAMS.chat];
      if (text !== undefined) {
        typeAndSend(text);
        await wait(1400);
      }
      if (PARAMS.twin && !cancelled) {
        // 两个场景共享同一批全局缓存纹理：销毁其中一个，另一个必须照常绘制。
        await wait(1200);
        const twinTicksBeforeUnmount = state.ticksByScene.twin ?? 0;
        const mainTicksBeforeUnmount = state.ticksByScene.main ?? 0;
        setTwin(false);
        await wait(1000);
        state.twin = {
          twinTicksBeforeUnmount,
          mainTicksBeforeUnmount,
          mainTicksAfterUnmount: state.ticksByScene.main ?? 0
        };
      }
      if (!cancelled && PARAMS.animStepMs > 0) {
        // 冻结状态下再推进一段，精确落到指定的动画帧。
        window.__fixtureStepAnimation?.(PARAMS.animStepMs);
        await nextFrame();
        await nextFrame();
      }
      if (!cancelled) {
        state.flowDone = true;
        if (PARAMS.failAfterMs > 0) {
          // 探针：就绪之后再把状态改成 failed，模拟"首次就绪、截图前失败"。
          window.setTimeout(() => {
            state.error =
              "探针：就绪后 " + PARAMS.failAfterMs + " 毫秒状态变为 failed";
          }, PARAMS.failAfterMs);
        }
      }
    };
    void run().catch((error: unknown) => {
      // 流程出错要让截图脚本立刻判失败，不能让它一直等到超时。
      if (!cancelled) {
        state.error = "夹具流程出错：" + (error instanceof Error ? error.message : String(error));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [settled, world]);

  const workingCount = EMPLOYEE_IDS.filter(
    (id) => snapshot.employees[id].sessionState === "working"
  ).length;
  // 探针可以把面板钉在某个员工上：场景选中别人时面板不跟着变。
  const activeEmployeeId = PARAMS.pinPanel ?? (selected ?? "assistant");

  return (
    <div className="office-shell">
      <StatusBar
        instituteName="乌贼研究院"
        now={FIXTURE_NOW}
        workingCount={workingCount}
        mode="demo"
      />
      <div className="office-shell__body">
        <div className="office-shell__stage">
          <OfficeStage
            snapshot={snapshot}
            selectedEmployeeId={selected}
            onSelectEmployee={(employeeId) => {
              setSelected(employeeId);
              setCollapsed(false);
            }}
            createScene={mainFactory}
          />
        </div>
        {twin ? (
          <div
            className="office-shell__stage"
            style={{
              position: "absolute",
              left: 16,
              bottom: 16,
              width: 320,
              height: 200,
              overflow: "hidden",
              border: "1px solid #443b32",
              zIndex: 5
            }}
          >
            <OfficeStage
              snapshot={snapshot}
              selectedEmployeeId={null}
              onSelectEmployee={() => undefined}
              createScene={twinFactory}
            />
          </div>
        ) : null}
        <ConversationPanel
          world={snapshot}
          activeEmployeeId={activeEmployeeId}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
          onSelectEmployee={setSelected}
        />
      </div>
    </div>
  );
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("缺少 React 根节点");
}

createRoot(rootElement).render(
  <StrictMode>
    <Fixture />
  </StrictMode>
);
