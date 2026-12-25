/// <reference types="node" />

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  OfficeScene,
  OfficeSceneFactory,
  OfficeSceneOptions
} from "../../contracts";
import type { EmployeeId, ViewportSize, WorldSnapshot } from "../../../../shared/world";
import {
  createOfficeStageRuntime,
  type OfficeStageApplication,
  type OfficeStageRuntimeEnvironment
} from "../officeStageRuntime";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>["resolve"];
  let reject!: Deferred<T>["reject"];
  const promise = new Promise<T>((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function createHost() {
  const children: HTMLCanvasElement[] = [];
  const host = {
    clientWidth: 1100,
    clientHeight: 700,
    appendChild(child: HTMLCanvasElement) {
      children.push(child);
      return child;
    },
    removeChild(child: HTMLCanvasElement) {
      const index = children.indexOf(child);
      if (index >= 0) children.splice(index, 1);
      return child;
    }
  };
  return {
    host: host as unknown as HTMLDivElement,
    children,
    setSize(width: number, height: number) {
      host.clientWidth = width;
      host.clientHeight = height;
    },
    removeChild: host.removeChild
  };
}

function createEventTarget() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener(type: string, listener: () => void) {
      const entries = listeners.get(type) ?? new Set<() => void>();
      entries.add(listener);
      listeners.set(type, entries);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    emit(type: string) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
    count() {
      let total = 0;
      for (const entries of listeners.values()) total += entries.size;
      return total;
    }
  };
}

function createEnvironment() {
  const windowEvents = createEventTarget();
  const documentEvents = createEventTarget();
  const mediaQueries: Array<{ query: string; listeners: Set<() => void> }> = [];
  const observers: Array<{
    connected: boolean;
    disconnect(): void;
    trigger(): void;
  }> = [];
  const window = {
    devicePixelRatio: 1,
    addEventListener: windowEvents.addEventListener,
    removeEventListener: windowEvents.removeEventListener,
    matchMedia(query: string) {
      const listeners = new Set<() => void>();
      mediaQueries.push({ query, listeners });
      return {
        addEventListener(_type: string, listener: () => void) {
          listeners.add(listener);
        },
        removeEventListener(_type: string, listener: () => void) {
          listeners.delete(listener);
        }
      };
    }
  };
  const document = {
    hidden: false,
    addEventListener: documentEvents.addEventListener,
    removeEventListener: documentEvents.removeEventListener
  };
  const environment: OfficeStageRuntimeEnvironment = {
    window,
    document,
    createResizeObserver(callback) {
      const observer = {
        connected: false,
        observe() {
          observer.connected = true;
        },
        disconnect() {
          observer.connected = false;
        },
        trigger() {
          if (observer.connected) callback();
        }
      };
      observers.push(observer);
      return observer;
    }
  };
  return {
    environment,
    observers,
    mediaQueries,
    resizeWindow() {
      windowEvents.emit("resize");
    },
    setDocumentHidden(hidden: boolean) {
      document.hidden = hidden;
      documentEvents.emit("visibilitychange");
    },
    setDevicePixelRatioSilently(value: number) {
      window.devicePixelRatio = value;
    },
    setDevicePixelRatio(value: number) {
      window.devicePixelRatio = value;
      const current = mediaQueries[mediaQueries.length - 1];
      if (current) {
        for (const listener of [...current.listeners]) listener();
      }
    },
    listenerCount() {
      return (
        windowEvents.count() +
        documentEvents.count() +
        mediaQueries.reduce((total, item) => total + item.listeners.size, 0)
      );
    }
  };
}

function createSceneDouble() {
  const resizes: ViewportSize[] = [];
  const updates: WorldSnapshot[] = [];
  const selections: Array<EmployeeId | null> = [];
  const stats = { ticks: 0, destroys: 0 };
  const scene: OfficeScene = {
    update(snapshot) {
      updates.push(snapshot);
    },
    setSelectedEmployee(employeeId) {
      selections.push(employeeId);
    },
    resize(viewport) {
      resizes.push(viewport);
    },
    tick() {
      stats.ticks += 1;
    },
    destroy() {
      stats.destroys += 1;
    }
  };
  return { scene, resizes, updates, selections, stats };
}

function createApplicationDouble(
  host: ReturnType<typeof createHost>,
  init: () => Promise<void>
) {
  const initCalls: Array<Parameters<OfficeStageApplication["init"]>[0]> = [];
  const tickerListeners = new Set<() => void>();
  const stats = { starts: 0, stops: 0, destroys: 0 };
  const attributes = new Map<string, string>();
  let running = false;
  const canvas = {
    width: 800,
    height: 600,
    style: {} as Record<string, string>,
    setAttribute(name: string, value: string) {
      attributes.set(name, value);
    }
  } as unknown as HTMLCanvasElement;
  const renderer = {
    screen: { width: 800, height: 600 },
    resolution: 1,
    resizeCalls: [] as Array<{ width: number; height: number; resolution: number }>,
    resize(width: number, height: number, resolution = 1) {
      this.resizeCalls.push({ width, height, resolution });
      this.screen = { width, height };
      this.resolution = resolution;
      canvas.width = Math.round(width * resolution);
      canvas.height = Math.round(height * resolution);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
  };
  const application: OfficeStageApplication = {
    stage: {} as OfficeSceneOptions["stage"],
    canvas,
    renderer,
    ticker: {
      deltaMS: 16,
      add(callback) {
        tickerListeners.add(callback);
      },
      remove(callback) {
        tickerListeners.delete(callback);
      }
    },
    init(options) {
      initCalls.push(options);
      return init();
    },
    start() {
      stats.starts += 1;
      running = true;
    },
    stop() {
      stats.stops += 1;
      running = false;
    },
    destroy() {
      stats.destroys += 1;
      running = false;
      host.removeChild(canvas);
    }
  };
  return {
    application,
    canvas,
    renderer,
    initCalls,
    stats,
    attributes,
    tickerListenerCount: () => tickerListeners.size,
    isRunning: () => running,
    tick() {
      if (!running) return;
      for (const listener of [...tickerListeners]) listener();
    }
  };
}

interface HarnessOptions {
  readonly host?: ReturnType<typeof createHost>;
  readonly environment?: ReturnType<typeof createEnvironment>;
  readonly init?: () => Promise<void>;
  readonly createScene?: OfficeSceneFactory;
}

function createHarness(options: HarnessOptions = {}) {
  const host = options.host ?? createHost();
  const environment = options.environment ?? createEnvironment();
  const application = createApplicationDouble(
    host,
    options.init ?? (() => Promise.resolve())
  );
  const scene = createSceneDouble();
  const selectedEmployees: EmployeeId[] = [];
  let factoryCalls = 0;
  let factoryOptions: OfficeSceneOptions | null = null;
  let errors = 0;
  const snapshot = { revision: 1 } as WorldSnapshot;
  const createScene: OfficeSceneFactory = (sceneOptions) => {
    factoryCalls += 1;
    factoryOptions = sceneOptions;
    return options.createScene
      ? options.createScene(sceneOptions)
      : scene.scene;
  };
  const runtime = createOfficeStageRuntime(
    {
      host: host.host,
      application: application.application,
      createScene,
      getSnapshot: () => snapshot,
      getSelectedEmployeeId: () => "assistant",
      onSelectEmployee: (employeeId) => selectedEmployees.push(employeeId),
      onError: () => {
        errors += 1;
      }
    },
    environment.environment
  );
  return {
    runtime,
    host,
    environment,
    application,
    scene,
    snapshot,
    selectedEmployees,
    factoryOptions: () => factoryOptions,
    factoryCalls: () => factoryCalls,
    errorCount: () => errors
  };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

test("正常挂载与幂等卸载只释放当前实例资源", async () => {
  const harness = createHarness();
  await harness.runtime.mount();
  assert.equal(harness.host.children.length, 1);
  assert.equal(harness.host.children[0], harness.application.canvas);
  assert.equal(harness.factoryCalls(), 1);
  assert.equal(harness.scene.resizes.length, 1);
  assert.deepEqual(harness.scene.resizes[0], { width: 1100, height: 700 });
  assert.deepEqual(harness.scene.updates, [harness.snapshot]);
  assert.deepEqual(harness.scene.selections, ["assistant"]);
  assert.equal(harness.application.isRunning(), true);
  assert.equal("resizeTo" in harness.application.initCalls[0]!, false);

  harness.application.tick();
  assert.equal(harness.scene.stats.ticks, 1);
  harness.runtime.dispose();
  harness.runtime.dispose();
  assert.equal(harness.scene.stats.destroys, 1);
  assert.equal(harness.application.stats.destroys, 1);
  assert.equal(harness.application.tickerListenerCount(), 0);
  assert.equal(harness.environment.observers[0]?.connected, false);
  assert.equal(harness.environment.listenerCount(), 0);
  assert.equal(harness.host.children.length, 0);
  const ticks = harness.scene.stats.ticks;
  harness.application.tick();
  assert.equal(harness.scene.stats.ticks, ticks);
});

test("Application 初始化尚未完成时卸载，迟到初始化只销毁自己的 Application", async () => {
  const init = deferred<void>();
  const harness = createHarness({ init: () => init.promise });
  const mounting = harness.runtime.mount();
  harness.runtime.dispose();
  assert.equal(harness.application.stats.destroys, 0);
  init.resolve();
  await mounting;
  assert.equal(harness.application.stats.destroys, 1);
  assert.equal(harness.factoryCalls(), 0);
  assert.equal(harness.environment.observers.length, 0);
  assert.equal(harness.environment.listenerCount(), 0);
  assert.equal(harness.host.children.length, 0);
  assert.equal(harness.errorCount(), 0);
});

test("A 先启动 B 后启动且 B 先完成，迟到的 A 不会清空或停止 B", async () => {
  const host = createHost();
  const environment = createEnvironment();
  const initA = deferred<void>();
  const a = createHarness({ host, environment, init: () => initA.promise });
  const b = createHarness({ host, environment });
  const mountingA = a.runtime.mount();
  a.runtime.dispose();
  await b.runtime.mount();
  b.application.tick();
  assert.equal(b.scene.stats.ticks, 1);

  initA.resolve();
  await mountingA;
  b.application.tick();
  assert.equal(b.scene.stats.ticks, 2);
  const nextSnapshot = { revision: 2 } as WorldSnapshot;
  b.runtime.update(nextSnapshot);
  assert.equal(b.scene.updates[b.scene.updates.length - 1], nextSnapshot);
  assert.equal(a.application.stats.destroys, 1);
  assert.equal(a.scene.stats.destroys, 0);
  assert.equal(b.application.stats.destroys, 0);
  assert.deepEqual(host.children, [b.application.canvas]);
  assert.equal(environment.observers.filter((item) => item.connected).length, 1);

  b.runtime.dispose();
  assert.equal(environment.listenerCount(), 0);
});

test("createScene 尚未完成时卸载，迟到场景立即销毁且不移除新画布", async () => {
  const pendingScene = deferred<OfficeScene>();
  const harness = createHarness({ createScene: () => pendingScene.promise });
  const mounting = harness.runtime.mount();
  await flushPromises();
  assert.equal(harness.factoryCalls(), 1);
  assert.equal(harness.environment.observers.length, 1);
  harness.runtime.dispose();
  pendingScene.resolve(harness.scene.scene);
  await mounting;
  assert.equal(harness.scene.stats.destroys, 1);
  assert.equal(harness.application.stats.destroys, 1);
  assert.equal(harness.environment.observers[0]?.connected, false);
  assert.equal(harness.environment.listenerCount(), 0);
  assert.equal(harness.host.children.length, 0);
});

test("Application 初始化失败时报告一次且没有残留监听或画布", async () => {
  const failure = new Error("init failed");
  const harness = createHarness({ init: () => Promise.reject(failure) });
  const originalError = console.error;
  console.error = () => {};
  try {
    await harness.runtime.mount();
  } finally {
    console.error = originalError;
  }
  assert.equal(harness.errorCount(), 1);
  assert.equal(harness.host.children.length, 0);
  assert.equal(harness.environment.observers.length, 0);
  assert.equal(harness.environment.listenerCount(), 0);
  assert.equal(harness.factoryCalls(), 0);
  harness.runtime.dispose();
  harness.runtime.dispose();
  assert.equal(harness.errorCount(), 1);
});

test("重复挂载与卸载不会累积 canvas、ticker 或监听器", async () => {
  const host = createHost();
  const environment = createEnvironment();
  for (let index = 0; index < 3; index += 1) {
    const harness = createHarness({ host, environment });
    await harness.runtime.mount();
    assert.equal(host.children.length, 1);
    harness.runtime.dispose();
    harness.runtime.dispose();
    assert.equal(harness.scene.stats.destroys, 1);
    assert.equal(harness.application.stats.destroys, 1);
    assert.equal(host.children.length, 0);
    assert.equal(environment.listenerCount(), 0);
  }
  assert.equal(environment.observers.filter((item) => item.connected).length, 0);
});

test("容器独立变化与连续侧边栏缩放同步 Renderer 和 Scene，并去除重复 resize", async () => {
  const harness = createHarness();
  await harness.runtime.mount();
  assert.equal(harness.application.renderer.resizeCalls.length, 1);
  assert.equal(harness.scene.resizes.length, 1);

  harness.host.setSize(780, 700);
  harness.environment.observers[0]?.trigger();
  assert.equal(harness.application.renderer.screen.width, 780);
  assert.equal(harness.scene.resizes.at(-1)?.width, 780);
  assert.equal(harness.application.renderer.resizeCalls.length, 2);
  assert.equal(harness.scene.resizes.length, 2);

  harness.environment.observers[0]?.trigger();
  assert.equal(harness.application.renderer.resizeCalls.length, 2);
  assert.equal(harness.scene.resizes.length, 2);

  for (const width of [1100, 780, 1100]) {
    harness.host.setSize(width, 700);
    harness.environment.observers[0]?.trigger();
    assert.equal(harness.application.renderer.screen.width, width);
    assert.equal(harness.scene.resizes.at(-1)?.width, width);
  }
  assert.equal(harness.application.renderer.resizeCalls.length, 5);
  assert.equal(harness.scene.resizes.length, 5);

  harness.host.setSize(1440, 900);
  harness.environment.resizeWindow();
  assert.equal(harness.application.renderer.screen.width, 1440);
  assert.equal(harness.application.renderer.screen.height, 900);
  assert.equal(harness.scene.resizes.at(-1)?.height, 900);
  harness.runtime.dispose();
});

test("零尺寸、页面最小化及恢复会暂停和恢复 ticker，不错误写入零尺寸", async () => {
  const harness = createHarness();
  await harness.runtime.mount();
  const rendererCalls = harness.application.renderer.resizeCalls.length;
  const sceneCalls = harness.scene.resizes.length;

  harness.host.setSize(0, 0);
  harness.environment.observers[0]?.trigger();
  assert.equal(harness.application.isRunning(), false);
  assert.equal(harness.application.renderer.resizeCalls.length, rendererCalls);
  assert.equal(harness.scene.resizes.length, sceneCalls);

  harness.host.setSize(1100, 700);
  harness.environment.observers[0]?.trigger();
  assert.equal(harness.application.isRunning(), true);
  harness.environment.setDocumentHidden(true);
  assert.equal(harness.application.isRunning(), false);
  harness.environment.setDocumentHidden(false);
  assert.equal(harness.application.isRunning(), true);
  assert.equal(harness.application.renderer.screen.width, 1100);
  harness.runtime.dispose();
  assert.equal(harness.application.isRunning(), false);
});

test("DPI 变化保持 CSS 逻辑尺寸与物理像素一致，媒体查询会持续重新订阅", async () => {
  const harness = createHarness();
  harness.environment.setDevicePixelRatio(2);
  await harness.runtime.mount();
  assert.equal(harness.application.initCalls[0]?.resolution, 2);
  assert.equal(harness.application.canvas.width, 2200);
  assert.equal(harness.application.canvas.style.width, "1100px");
  assert.equal(harness.application.renderer.resolution, 2);

  const initialRendererCalls = harness.application.renderer.resizeCalls.length;
  const initialSceneCalls = harness.scene.resizes.length;
  harness.environment.setDevicePixelRatio(3);
  assert.equal(harness.application.renderer.resizeCalls.length, initialRendererCalls);
  assert.equal(harness.scene.resizes.length, initialSceneCalls);
  assert.equal(harness.environment.mediaQueries.at(-1)?.query, "(resolution: 3dppx)");

  harness.environment.setDevicePixelRatio(1.5);
  assert.equal(harness.application.renderer.resizeCalls.length, initialRendererCalls + 1);
  assert.equal(harness.application.renderer.resolution, 1.5);
  assert.equal(harness.application.canvas.width, 1650);
  assert.equal(harness.application.canvas.style.width, "1100px");
  assert.equal(harness.scene.resizes.length, initialSceneCalls + 1);

  harness.host.setSize(780, 700);
  harness.environment.observers[0]?.trigger();
  assert.equal(harness.application.canvas.width, 1170);
  assert.equal(
    harness.application.canvas.width / harness.application.renderer.resolution,
    harness.application.renderer.screen.width
  );
  harness.factoryOptions()?.onSelectEmployee("researcher");
  assert.deepEqual(harness.selectedEmployees, ["researcher"]);
  harness.runtime.dispose();
  assert.equal(harness.environment.listenerCount(), 0);
});

test("场景异步加载期间的容器与 DPI 变化在完成后应用最新尺寸", async () => {
  const pendingScene = deferred<OfficeScene>();
  const harness = createHarness({ createScene: () => pendingScene.promise });
  harness.environment.setDevicePixelRatio(2);
  const mounting = harness.runtime.mount();
  await flushPromises();
  harness.host.setSize(780, 640);
  harness.environment.setDevicePixelRatioSilently(1.5);
  harness.environment.observers[0]?.trigger();
  assert.equal(harness.application.renderer.screen.width, 780);
  assert.equal(harness.scene.resizes.length, 0);
  pendingScene.resolve(harness.scene.scene);
  await mounting;
  assert.equal(harness.application.renderer.resolution, 1.5);
  assert.deepEqual(harness.scene.resizes, [{ width: 780, height: 640 }]);
  harness.runtime.dispose();
});

test("resize 与 matchMedia 事件都缺失时，tick 仍能收敛 DPI 与媒体查询", async () => {
  const harness = createHarness();
  harness.environment.setDevicePixelRatio(2);
  await harness.runtime.mount();
  assert.equal(harness.application.canvas.width, 2200);

  harness.environment.setDevicePixelRatioSilently(1);
  harness.application.tick();
  assert.equal(harness.application.renderer.resolution, 1);
  assert.equal(harness.application.canvas.width, 1100);
  assert.equal(harness.environment.mediaQueries.at(-1)?.query, "(resolution: 1dppx)");

  harness.environment.setDevicePixelRatioSilently(1.5);
  harness.application.tick();
  assert.equal(harness.application.renderer.resolution, 1.5);
  assert.equal(harness.application.canvas.width, 1650);
  assert.equal(harness.environment.mediaQueries.at(-1)?.query, "(resolution: 1.5dppx)");
  assert.deepEqual(harness.scene.resizes, [
    { width: 1100, height: 700 },
    { width: 1100, height: 700 },
    { width: 1100, height: 700 }
  ]);
  harness.runtime.dispose();
  assert.equal(harness.environment.listenerCount(), 0);
});

test("DPR 2 → 1.5 → 2 在 CSS 尺寸不变时同步 Scene，重复事件不重复 resize", async () => {
  const harness = createHarness();
  harness.environment.setDevicePixelRatio(2);
  await harness.runtime.mount();
  assert.equal(harness.application.renderer.resizeCalls.length, 1);
  assert.equal(harness.scene.resizes.length, 1);

  harness.environment.setDevicePixelRatio(1.5);
  assert.equal(harness.application.renderer.resolution, 1.5);
  assert.equal(harness.scene.resizes.length, 2);
  harness.environment.setDevicePixelRatio(1.5);
  assert.equal(harness.application.renderer.resizeCalls.length, 2);
  assert.equal(harness.scene.resizes.length, 2);

  harness.environment.setDevicePixelRatio(2);
  assert.equal(harness.application.renderer.resolution, 2);
  assert.equal(harness.application.renderer.resizeCalls.length, 3);
  assert.equal(harness.scene.resizes.length, 3);
  assert.deepEqual(
    harness.application.renderer.resizeCalls.map((call) => call.resolution),
    [2, 1.5, 2]
  );
  assert.deepEqual(harness.scene.resizes, [
    { width: 1100, height: 700 },
    { width: 1100, height: 700 },
    { width: 1100, height: 700 }
  ]);
  harness.runtime.dispose();
});

test("DPR 1 → 2 在 CSS 尺寸不变时同步 Scene 和物理像素", async () => {
  const harness = createHarness();
  await harness.runtime.mount();
  assert.equal(harness.application.canvas.width, 1100);
  harness.environment.setDevicePixelRatio(2);
  assert.equal(harness.application.renderer.resolution, 2);
  assert.equal(harness.application.canvas.width, 2200);
  assert.equal(harness.application.canvas.style.width, "1100px");
  assert.deepEqual(harness.scene.resizes, [
    { width: 1100, height: 700 },
    { width: 1100, height: 700 }
  ]);
  harness.runtime.dispose();
});

test("DPI 与窗口尺寸同时变化时 Renderer 和 Scene 各同步一次", async () => {
  const harness = createHarness();
  await harness.runtime.mount();
  harness.host.setSize(780, 640);
  harness.environment.setDevicePixelRatio(2);
  harness.environment.resizeWindow();
  assert.equal(harness.application.renderer.resizeCalls.length, 2);
  assert.equal(harness.scene.resizes.length, 2);
  assert.equal(harness.application.canvas.width, 1560);
  assert.equal(harness.application.canvas.style.width, "780px");
  assert.deepEqual(harness.scene.resizes.at(-1), { width: 780, height: 640 });
  harness.environment.resizeWindow();
  assert.equal(harness.application.renderer.resizeCalls.length, 2);
  assert.equal(harness.scene.resizes.length, 2);
  harness.runtime.dispose();
});

test("窗口隐藏期间未收到 DPI 事件，恢复后使用最新有效分辨率", async () => {
  const harness = createHarness();
  harness.environment.setDevicePixelRatio(2);
  await harness.runtime.mount();
  harness.environment.setDocumentHidden(true);
  harness.environment.setDevicePixelRatioSilently(1);
  assert.equal(harness.application.renderer.resizeCalls.length, 1);
  assert.equal(harness.scene.resizes.length, 1);
  assert.equal(harness.application.isRunning(), false);

  harness.environment.setDocumentHidden(false);
  assert.equal(harness.application.renderer.resolution, 1);
  assert.equal(harness.application.canvas.width, 1100);
  assert.equal(harness.application.canvas.style.width, "1100px");
  assert.equal(harness.application.renderer.resizeCalls.length, 2);
  assert.equal(harness.scene.resizes.length, 2);
  assert.equal(harness.application.isRunning(), true);
  harness.runtime.dispose();
});
