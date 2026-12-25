#!/usr/bin/env bash
# LifeOS production artifact + Docker image build (local-dev deployment target).
#
# Steps (all build artifacts are written to $HOME/.cache/lifeos/docker-build,
# never into the source repository):
#   1. API: esbuild bundle of apps/api/src/main.ts -> api/dist/main.cjs
#      plus scripts/docker/container-init.ts -> api/dist/container-init.mjs
#   2. Web: Vite production build -> web/site (static assets)
#   3. db-init: reviewed SQL migrations + init-db.sh
#   4. Docker images: lifeos-api:local, lifeos-web:local, lifeos-db-init:local
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CALLER_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
RUNTIME_DIR="$HOME/.cache/lifeos/runtime"
CACHE_ROOT="$HOME/.cache/lifeos"
BUILD_ROOT="${LIFEOS_DOCKER_BUILD_ROOT:-$CACHE_ROOT/docker-build}"

log() { printf '[lifeos-build] %s\n' "$*"; }
fail() { printf '[lifeos-build] ERROR: %s\n' "$*" >&2; exit 1; }

# When invoked from the NAS canonical tree, sync first and delegate to the runtime mirror.
if [ "$CALLER_ROOT" != "$(cd "$RUNTIME_DIR" 2>/dev/null && pwd -P || true)" ]; then
  log "同步源码到运行镜像 $RUNTIME_DIR ..."
  (cd "$CALLER_ROOT" && bash scripts/devbridge/devbridge.sh sync)
  exec bash "$RUNTIME_DIR/scripts/docker/build.sh" "$@"
fi

ROOT="$RUNTIME_DIR"
cd "$ROOT"
[ -d node_modules ] || fail "运行镜像缺少 node_modules；请在线执行 bash scripts/devbridge/devbridge.sh install"

EXPECTED_NODE="$(tr -d '[:space:]' <"$ROOT/.nvmrc" 2>/dev/null || true)"
if [ -n "$EXPECTED_NODE" ] && [ -x "$HOME/.nvm/versions/node/v${EXPECTED_NODE}/bin/node" ]; then
  export PATH="$HOME/.nvm/versions/node/v${EXPECTED_NODE}/bin:$PATH"
fi

ESBUILD="$ROOT/node_modules/.bin/esbuild"
VITE="$ROOT/node_modules/.bin/vite"
[ -x "$ESBUILD" ] || fail "未找到 esbuild（${ESBUILD}）"
[ -x "$VITE" ] || fail "未找到 vite（${VITE}）"
command -v docker >/dev/null 2>&1 || fail "未找到 docker 命令"
docker info >/dev/null 2>&1 || fail "Docker 守护进程未运行；请先启动 Docker Desktop"

rm -rf "$BUILD_ROOT"
mkdir -p \
  "$BUILD_ROOT/api/dist" \
  "$BUILD_ROOT/web/site" \
  "$BUILD_ROOT/db-init/migrations"

# ---------------------------------------------------------------------------
# 1. API bundle (single-file production bundle; third-party deps inlined)
# ---------------------------------------------------------------------------
log "构建 API 产物（esbuild）..."
# Optional peer modules NestJS loads lazily only when the corresponding
# feature is used; none of them are required by this API.
API_OPTIONAL_EXTERNALS=(
  --external:pg-native
  --external:@nestjs/microservices
  --external:@nestjs/microservices/microservices-module.js
  --external:@nestjs/platform-express
  --external:@nestjs/websockets/socket-module.js
  --external:@fastify/multipart
  --external:@fastify/static
  --external:@fastify/view
  --external:class-validator
  --external:class-transformer
)
"$ESBUILD" apps/api/src/main.ts \
  --bundle \
  --platform=node \
  --format=cjs \
  --target=node26 \
  --tsconfig=apps/api/tsconfig.json \
  "${API_OPTIONAL_EXTERNALS[@]}" \
  --log-level=warning \
  --outfile="$BUILD_ROOT/api/dist/main.cjs"

"$ESBUILD" scripts/docker/container-init.ts \
  --bundle \
  --platform=node \
  --format=cjs \
  --target=node26 \
  --tsconfig=tsconfig.core.json \
  --external:pg-native \
  --log-level=warning \
  --outfile="$BUILD_ROOT/api/dist/container-init.cjs"

printf '{"name":"lifeos-api-runtime","private":true,"version":"0.1.0","type":"module"}\n' \
  >"$BUILD_ROOT/api/package.json"

# ---------------------------------------------------------------------------
# 2. Web production build (Vite)
# ---------------------------------------------------------------------------
log "构建 Web 产物（vite build）..."
(
  cd apps/web
  "$VITE" build --logLevel warn
)
rm -rf "$BUILD_ROOT/web/site"
cp -R apps/web/dist "$BUILD_ROOT/web/site"
cp infrastructure/compose/nginx.conf "$BUILD_ROOT/web/nginx.conf"
cp infrastructure/compose/jianwei-auth.inc "$BUILD_ROOT/web/jianwei-auth.inc"

# ---------------------------------------------------------------------------
# 3. Database init context
# ---------------------------------------------------------------------------
cp scripts/docker/init-db.sh "$BUILD_ROOT/db-init/init-db.sh"
chmod 0755 "$BUILD_ROOT/db-init/init-db.sh"
# Copy every ordered numeric migration (0001..NNNN); the old `000*.sql` glob
# silently skipped 0010 and later files, breaking the db-init image contents.
cp packages/database/migrations/[0-9][0-9][0-9][0-9]_*.sql "$BUILD_ROOT/db-init/migrations/"

# ---------------------------------------------------------------------------
# 4. Docker images (base images pinned by tag + digest in Dockerfiles)
# ---------------------------------------------------------------------------
log "构建 Docker 镜像 ..."
docker build -q -f "$ROOT/infrastructure/compose/Dockerfile.db-init" \
  -t lifeos-db-init:local "$BUILD_ROOT/db-init"
docker build -q -f "$ROOT/infrastructure/compose/Dockerfile.api" \
  -t lifeos-api:local "$BUILD_ROOT/api"
docker build -q -f "$ROOT/infrastructure/compose/Dockerfile.web" \
  -t lifeos-web:local "$BUILD_ROOT/web"

docker image ls --format '{{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.ID}}' \
  | grep -E '^lifeos-(api|web|db-init):local[[:space:]]' || true

log "构建完成（产物目录：${BUILD_ROOT}）"
