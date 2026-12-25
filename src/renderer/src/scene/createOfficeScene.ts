// 场景入口：把像素办公室画到技术负责人创建好的 Pixi 舞台上。
//
// 场景只读世界模块的布局、朝向和快照，不自己创建 Application，也不碰世界逻辑。

import { Container } from "pixi.js";
import type {
  EmployeeId,
  OfficeMap,
  ViewportSize,
  WorldSnapshot
} from "../../../shared/world";
import { EMPLOYEE_IDS } from "../../../shared/world";
import type { OfficeSceneFactory } from "../contracts";
import { OFFICE_MAP } from "../world/layout";
import { CatView, EmployeeView, type ActorCallbacks } from "./actors";
import { loadSceneAssets, sceneAtlas } from "./assets";
import { fitCamera } from "./camera";
import { buildRoom, requiredSpriteKeys, type Room } from "./room";

/** 角色自己的精灵：影子、选中光圈和状态气泡。 */
const ACTOR_SPRITE_KEYS: readonly string[] = [
  "shadow-actor",
  "shadow-cat",
  "fx-select-ring",
  "icon-waiting",
  "icon-unknown"
];

const SHEET_KEYS: readonly string[] = [
  "employee-assistant",
  "employee-researcher",
  "employee-reviewer",
  "cat"
];

function mapKey(map: OfficeMap): string {
  return map.id + ":" + map.columns + "x" + map.rows + ":" + JSON.stringify(map.furniture);
}

export const createOfficeScene: OfficeSceneFactory = async ({ stage, onSelectEmployee }) => {
  const atlas = sceneAtlas();
  const assets = await loadSceneAssets(
    [...requiredSpriteKeys(OFFICE_MAP, atlas), ...ACTOR_SPRITE_KEYS],
    SHEET_KEYS
  );

  const root = new Container();
  stage.addChild(root);

  let room: Room | null = null;
  let builtMapKey = "";
  const views = new Map<EmployeeId, EmployeeView>();
  let cat: CatView | null = null;
  let snapshot: WorldSnapshot | null = null;
  let selected: EmployeeId | null = null;
  let hovered: EmployeeId | null = null;
  let viewport: ViewportSize = { width: 0, height: 0 };
  let clockMs = 0;

  const callbacks: ActorCallbacks = {
    onSelectEmployee: (id) => {
      onSelectEmployee(id);
    },
    onHoverEmployee: (id) => {
      if (hovered === id) {
        return;
      }
      hovered = id;
      applyActors();
    }
  };

  const applyCamera = (): void => {
    if (!room || viewport.width <= 0 || viewport.height <= 0) {
      return;
    }
    const camera = fitCamera(viewport, room.bounds, window.devicePixelRatio || 1);
    root.scale.set(camera.scale);
    root.position.set(camera.x, camera.y);
    // 静态层是合成好的整张图，接缝已经消除；两层用同一种采样方式，画面才一致。
    // 共享纹理按 URL 复用，同一个窗口里只有一个场景时不会互相干扰。
    room.setScaleMode(camera.crisp ? "nearest" : "linear");
    assets.setScaleMode(camera.crisp ? "nearest" : "linear");
    for (const view of views.values()) {
      view.setTagScale(camera.scale);
    }
  };

  const ensureRoom = (map: OfficeMap): Room => {
    const key = mapKey(map);
    if (room && key === builtMapKey) {
      return room;
    }
    if (room) {
      root.removeChild(room.root);
      for (const view of views.values()) {
        view.destroy();
      }
      if (cat) {
        cat.destroy();
      }
      room.destroy();
    }
    views.clear();
    cat = null;
    room = buildRoom(map, assets);
    builtMapKey = key;
    root.addChild(room.root);
    for (const id of EMPLOYEE_IDS) {
      views.set(id, new EmployeeView(assets, room, id, callbacks));
    }
    cat = new CatView(assets, room);
    applyCamera();
    return room;
  };

  const applyActors = (): void => {
    if (!snapshot) {
      return;
    }
    const current = ensureRoom(snapshot.map);
    for (const id of EMPLOYEE_IDS) {
      const employee = snapshot.employees[id];
      const view = views.get(id);
      if (employee && view) {
        view.apply(employee, selected === id, hovered === id);
      }
    }
    cat?.apply(snapshot.cat, snapshot.map, current);
  };

  // 先按世界布局把房间搭起来，第一次快照到来之前也有东西可看。
  ensureRoom(OFFICE_MAP);

  return {
    update(next) {
      snapshot = next;
      applyActors();
    },
    setSelectedEmployee(employeeId) {
      selected = employeeId;
      applyActors();
    },
    resize(next) {
      viewport = next;
      applyCamera();
    },
    tick(deltaMs) {
      clockMs += deltaMs;
      for (const view of views.values()) {
        view.tick(deltaMs, clockMs);
      }
      cat?.tick(deltaMs);
    },
    destroy() {
      for (const view of views.values()) {
        view.destroy();
      }
      views.clear();
      cat?.destroy();
      cat = null;
      if (room) {
        room.destroy();
        room = null;
      }
      stage.removeChild(root);
      root.destroy({ children: true });
      assets.destroy();
    }
  };
};
