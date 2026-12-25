// 视觉夹具的开发服务器：只服务 src/renderer，不启动 Electron 主进程。
//
// 用法（仓库根目录）：
//   npx vite --config src/renderer/src/scene/dev/vite.config.mts
// 然后打开 http://127.0.0.1:5199/src/scene/dev/fixture.html?panel=open&select=assistant

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const rendererRoot = fileURLToPath(new URL("../../../", import.meta.url));

export default defineConfig({
  root: rendererRoot,
  base: "./",
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 5199,
    strictPort: true
  }
});
