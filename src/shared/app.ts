export const APP_INFO_IPC_CHANNEL = "app:get-info";

export interface AppInfo {
  readonly name: string;
  readonly version: string;
}
