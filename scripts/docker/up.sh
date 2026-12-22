#!/usr/bin/env bash
# Start the LifeOS local Docker deployment (db + db-init + api-init + api + web).
#
# First run generates local-only credentials at $HOME/.cache/lifeos/docker.env
# (mode 600) if missing. Images are built automatically when absent.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CALLER_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
RUNTIME_DIR="$HOME/.cache/lifeos/runtime"
CACHE_ROOT="$HOME/.cache/lifeos"
ENV_FILE="${LIFEOS_DOCKER_ENV_FILE:-$CACHE_ROOT/docker.env}"

log() { printf '[lifeos-docker] %s\n' "$*"; }
fail() { printf '[lifeos-docker] ERROR: %s\n' "$*" >&2; exit 1; }

if [ "$CALLER_ROOT" != "$(cd "$RUNTIME_DIR" 2>/dev/null && pwd -P || true)" ]; then
  log "同步源码到运行镜像 $RUNTIME_DIR ..."
  (cd "$CALLER_ROOT" && bash scripts/devbridge/devbridge.sh sync)
  exec bash "$RUNTIME_DIR/scripts/docker/up.sh" "$@"
fi

ROOT="$RUNTIME_DIR"
cd "$ROOT"
command -v docker >/dev/null 2>&1 || fail "未找到 docker 命令"
docker info >/dev/null 2>&1 || fail "Docker 守护进程未运行；请先启动 Docker Desktop"

if [ ! -f "$ENV_FILE" ]; then
  command -v openssl >/dev/null 2>&1 || fail "未找到 openssl，无法生成随机数据库口令"
  umask 077
  migrator_pw="$(openssl rand -hex 24)"
  app_pw="$(openssl rand -hex 24)"
  cat >"$ENV_FILE" <<EOF
# LifeOS local Docker deployment credentials (generated locally; never commit).
# Database passwords must stay URL-safe (hex) because they are embedded in connection URLs.
POSTGRES_MIGRATOR_PASSWORD=$migrator_pw
LIFEOS_APP_DB_PASSWORD=$app_pw
LIFEOS_DOCKER_DB_NAME=lifeos
LIFEOS_OWNER_LOGIN=${LIFEOS_OWNER_LOGIN:-owner}
LIFEOS_OWNER_PASSWORD=${LIFEOS_OWNER_PASSWORD:-lifeos-local-demo-2026}
LIFEOS_OWNER_DISPLAY_NAME=Owner
LIFEOS_OWNER_WORKSPACE=个人空间
LIFEOS_SEED_DEMO=${LIFEOS_SEED_DEMO:-true}
LIFEOS_COOKIE_SECURE=false
LIFEOS_WEB_PORT=${LIFEOS_WEB_PORT:-${WEB_PORT:-8080}}
LIFEOS_MAX_UPLOAD_BYTES=${LIFEOS_MAX_UPLOAD_BYTES:-5242880}
EOF
  chmod 600 "$ENV_FILE"
  log "已生成本地 Docker 凭据文件：$ENV_FILE"
fi

if ! docker image inspect lifeos-api:local >/dev/null 2>&1 \
  || ! docker image inspect lifeos-web:local >/dev/null 2>&1 \
  || ! docker image inspect lifeos-db-init:local >/dev/null 2>&1; then
  log "本地镜像不存在，先执行构建 ..."
  bash "$ROOT/scripts/docker/build.sh"
fi

compose() {
  docker compose -p lifeos-local \
    -f "$ROOT/infrastructure/compose/docker-compose.yml" \
    --env-file "$ENV_FILE" "$@"
}

log "启动 Docker 服务栈（db → db-init → api-init → api → web）..."
compose up -d --remove-orphans

web_port="$(grep -E '^LIFEOS_WEB_PORT=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '[:space:]')"
web_port="${web_port:-8080}"
owner_login="$(grep -E '^LIFEOS_OWNER_LOGIN=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '[:space:]')"
owner_login="${owner_login:-owner}"
owner_password="$(grep -E '^LIFEOS_OWNER_PASSWORD=' "$ENV_FILE" | tail -n 1 | cut -d= -f2-)"
owner_workspace="$(grep -E '^LIFEOS_OWNER_WORKSPACE=' "$ENV_FILE" | tail -n 1 | cut -d= -f2-)"
owner_workspace="${owner_workspace:-个人空间}"

READY=0
for _ in $(seq 1 120); do
  if curl -fsS "http://127.0.0.1:${web_port}/api/v1/health/live" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done

if [ "$READY" != "1" ]; then
  echo "--- docker compose ps ---" >&2
  compose ps >&2 || true
  echo "--- recent logs ---" >&2
  compose logs --tail=40 db db-init api-init api web >&2 || true
  fail "Docker 服务未在预期时间内就绪"
fi

api_init_log="$(docker logs lifeos-local-api-init 2>&1 | grep -E '^\{' | tr '\n' ' ' || true)"

cat <<INFO

  知生 · LifeOS 本地 Docker 部署已启动
  ──────────────────────────────────────────────
  浏览器打开：  http://127.0.0.1:${web_port}
  登录名：      ${owner_login}
  登录密码：    ${owner_password}
  当前空间：    ${owner_workspace}
  初始化输出：  ${api_init_log:-（见 docker compose logs api-init）}
  停止：        pnpm docker:down
  重置数据：    pnpm docker:down -- --reset
INFO
