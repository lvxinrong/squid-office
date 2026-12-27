import type {
  OfficeScene,
  OfficeSceneFactory,
  OfficeSceneOptions
} from "../contracts";
import type {
  EmployeeId,
  ViewportSize,
  WorldSnapshot
} from "../../../shared/world";

export interface OfficeStageApplication {
  readonly stage: OfficeSceneOptions["stage"];
  readonly canvas: HTMLCanvasElement;
  readonly ticker: {
    readonly deltaMS: number;
    add(callback: () => void): void;
    remove(callback: () => void): void;
  };
  readonly renderer: {
    resize(width: number, height: number, resolution?: number): void;
  };
  init(options: {
    autoStart: boolean;
    autoDensity: boolean;
    antialias: boolean;
    backgroundAlpha: number;
    hello: boolean;
    preference: "webgl";
    resolution: number;
    roundPixels: boolean;
  }): Promise<void>;
  start(): void;
  stop(): void;
  destroy(options: { removeView: boolean }): void;
}

export interface StageEventTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface StageDocument extends StageEventTarget {
  readonly hidden: boolean;
}

export interface StageMediaQuery extends StageEventTarget {}

export interface StageWindow extends StageEventTarget {
  readonly devicePixelRatio: number;
  matchMedia(query: string): StageMediaQuery;
}

export interface StageResizeObserver {
  observe(host: HTMLDivElement): void;
  disconnect(): void;
}

export interface OfficeStageRuntimeEnvironment {
  readonly document: StageDocument;
  readonly window: StageWindow;
  createResizeObserver(callback: () => void): StageResizeObserver;
}

export interface OfficeStageRuntimeOptions {
  readonly host: HTMLDivElement;
  readonly application: OfficeStageApplication;
  readonly createScene: OfficeSceneFactory;
  readonly getSnapshot: () => WorldSnapshot | null;
  readonly getSelectedEmployeeId: () => EmployeeId | null;
  readonly onSelectEmployee: (employeeId: EmployeeId) => void;
  readonly onError: () => void;
}

export interface OfficeStageRuntime {
  mount(): Promise<void>;
  dispose(): void;
  update(snapshot: WorldSnapshot | null): void;
  setSelectedEmployee(employeeId: EmployeeId | null): void;
}

function defaultEnvironment(): OfficeStageRuntimeEnvironment {
  return {
    document: document as unknown as StageDocument,
    window: window as unknown as StageWindow,
    createResizeObserver: (callback) => new ResizeObserver(callback)
  };
}

export function createOfficeStageRuntime(
  options: OfficeStageRuntimeOptions,
  environment: OfficeStageRuntimeEnvironment = defaultEnvironment()
): OfficeStageRuntime {
  const { host, application } = options;
  let initialized = false;
  let disposed = false;
  let destroyed = false;
  let scene: OfficeScene | null = null;
  let resizeObserver: StageResizeObserver | null = null;
  let resolutionQuery: StageMediaQuery | null = null;
  let watchedDevicePixelRatio = -1;
  let viewportHidden = false;
  let tickerRunning = false;
  let rendererWidth = -1;
  let rendererHeight = -1;
  let rendererResolution = -1;
  let sceneWidth = -1;
  let sceneHeight = -1;
  let sceneResolution = -1;

  const devicePixelRatio = (): number => {
    const value = environment.window.devicePixelRatio;
    return Number.isFinite(value) && value > 0 ? value : 1;
  };

  const resolution = (): number => Math.min(devicePixelRatio(), 2);

  const tick = () => {
    if (disposed || !scene) {
      return;
    }
    if (devicePixelRatio() !== watchedDevicePixelRatio) {
      watchResolution();
      syncViewport();
    }
    scene.tick(application.ticker.deltaMS);
  };

  const syncTicker = () => {
    if (!initialized || destroyed) {
      return;
    }
    const shouldRun =
      !disposed && scene !== null && !environment.document.hidden && !viewportHidden;
    if (shouldRun === tickerRunning) {
      return;
    }
    tickerRunning = shouldRun;
    if (shouldRun) {
      application.start();
    } else {
      application.stop();
    }
  };

  const syncViewport = () => {
    if (!initialized || disposed || destroyed) {
      return;
    }
    watchResolution();
    const width = host.clientWidth;
    const height = host.clientHeight;
    viewportHidden = width <= 0 || height <= 0;
    if (viewportHidden) {
      syncTicker();
      return;
    }

    const nextResolution = resolution();
    if (
      width !== rendererWidth ||
      height !== rendererHeight ||
      nextResolution !== rendererResolution
    ) {
      application.renderer.resize(width, height, nextResolution);
      rendererWidth = width;
      rendererHeight = height;
      rendererResolution = nextResolution;
    }

    if (
      scene &&
      (width !== sceneWidth ||
        height !== sceneHeight ||
        nextResolution !== sceneResolution)
    ) {
      const viewport: ViewportSize = { width, height };
      scene.resize(viewport);
      sceneWidth = width;
      sceneHeight = height;
      sceneResolution = nextResolution;
    }
    syncTicker();
  };

  const handleResolutionChange = () => {
    watchResolution();
    syncViewport();
  };

  const detachResolutionQuery = () => {
    resolutionQuery?.removeEventListener("change", handleResolutionChange);
    resolutionQuery = null;
  };

  const watchResolution = () => {
    if (disposed) {
      return;
    }
    const nextDevicePixelRatio = devicePixelRatio();
    if (nextDevicePixelRatio === watchedDevicePixelRatio) {
      return;
    }
    detachResolutionQuery();
    watchedDevicePixelRatio = nextDevicePixelRatio;
    resolutionQuery = environment.window.matchMedia(
      `(resolution: ${nextDevicePixelRatio}dppx)`
    );
    resolutionQuery.addEventListener("change", handleResolutionChange);
  };

  const destroyApplication = () => {
    if (destroyed || !initialized) {
      return;
    }
    destroyed = true;
    application.ticker.remove(tick);
    application.stop();
    application.destroy({ removeView: true });
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    resizeObserver?.disconnect();
    resizeObserver = null;
    environment.window.removeEventListener("resize", syncViewport);
    environment.document.removeEventListener("visibilitychange", syncViewport);
    detachResolutionQuery();
    const ownedScene = scene;
    scene = null;
    try {
      ownedScene?.destroy();
    } finally {
      destroyApplication();
    }
  };

  const mount = async () => {
    if (disposed) {
      return;
    }
    try {
      await application.init({
        autoStart: false,
        autoDensity: true,
        antialias: false,
        backgroundAlpha: 0,
        hello: false,
        preference: "webgl",
        resolution: resolution(),
        roundPixels: true
      });
      initialized = true;
      if (disposed) {
        destroyApplication();
        return;
      }

      application.canvas.style.display = "block";
      application.canvas.setAttribute("aria-label", "乌贼研究院像素办公室");
      host.appendChild(application.canvas);
      resizeObserver = environment.createResizeObserver(syncViewport);
      resizeObserver.observe(host);
      environment.window.addEventListener("resize", syncViewport);
      environment.document.addEventListener("visibilitychange", syncViewport);
      watchResolution();
      syncViewport();

      const candidate = await options.createScene({
        stage: application.stage,
        canvas: application.canvas,
        onSelectEmployee: options.onSelectEmployee
      });
      if (disposed) {
        candidate.destroy();
        return;
      }

      scene = candidate;
      syncViewport();
      const snapshot = options.getSnapshot();
      if (snapshot) {
        scene.update(snapshot);
      }
      scene.setSelectedEmployee(options.getSelectedEmployeeId());
      application.ticker.add(tick);
      syncTicker();
    } catch (error) {
      const shouldReport = !disposed;
      dispose();
      if (shouldReport) {
        console.error("像素办公室初始化失败", error);
        options.onError();
      }
    }
  };

  return {
    mount,
    dispose,
    update(snapshot) {
      if (!disposed && snapshot) {
        scene?.update(snapshot);
      }
    },
    setSelectedEmployee(employeeId) {
      if (!disposed) {
        scene?.setSelectedEmployee(employeeId);
      }
    }
  };
}
