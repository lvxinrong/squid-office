import type { AppInfo } from "./app";
import type { WorkspaceBridge } from "./workspace";

export interface SquidOfficeBridge {
  getAppInfo(): Promise<AppInfo>;
  readonly workspaces: WorkspaceBridge;
}
