#!/usr/bin/env bash
# 重新生成像素资源（PNG 精灵、精灵表、atlas.json）。
# 用法：bash src/renderer/src/scene/tools/build-assets.sh [--review <目录>] [--only <键前缀>] [--scale <倍数>]
# 只依赖仓库里已有的 tsc 和 node，不安装任何东西。
set -euo pipefail

root="$(cd "$(dirname "$0")/../../../../.." && pwd)"
cd "$root"

cache="node_modules/.cache/squid-scene-tools"
rm -rf "$cache"

npx tsc --ignoreConfig --target es2022 --module nodenext --types node --strict --skipLibCheck \
  --noUnusedLocals --noUnusedParameters --noUncheckedIndexedAccess --noImplicitOverride \
  --noFallthroughCasesInSwitch --outDir "$cache" \
  src/renderer/src/scene/tools/*.ts src/renderer/src/scene/tools/*.cts \
  src/renderer/src/scene/tools/art/*.ts \
  src/renderer/src/scene/floorVariants.ts src/renderer/src/scene/atlasTypes.ts \
  src/renderer/src/scene/placement.ts src/renderer/src/scene/decor.ts \
  src/renderer/src/scene/keyboard.ts src/renderer/src/scene/catLoaf.ts \
  src/renderer/src/world/layout.ts src/renderer/src/world/occupancy.ts src/shared/world.ts

node "$cache/renderer/src/scene/tools/build-assets.cjs" "$@"
