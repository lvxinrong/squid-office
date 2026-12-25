/// <reference types="vite/client" />

import type { SquidOfficeBridge } from "../../shared/bridge";

declare global {
  interface Window {
    readonly squidOffice: SquidOfficeBridge;
  }
}

export {};
