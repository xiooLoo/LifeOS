#!/usr/bin/env bash
# LifeOS local one-command launcher (development verification only).
#
# What it does:
#   1. Mirrors the NAS source tree into the Mac runtime mirror (one-way sync).
#   2. Ensures the local disposable PostgreSQL 18 instance is running.
#   3. Applies the reviewed core migrations (0005/0006) when missing.
#   4. Bootstraps the local Owner credential when no OWNER exists.
#   5. Seeds synthetic demo entries/documents when the workspace is empty.
#   6. Starts the API (127.0.0.1:3100) and Web dev server (127.0.0.1:5173).
#
# Everything stays on this Mac; no NAS service, Docker, build, or production
# database is touched. Local credentials are read from
# $HOME/.cache/lifeos/pg-p404.credentials (never stored in the repository).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CALLER_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
RUNTIME_DIR="$HOME/.cache/lifeos/runtime"
CACHE_ROOT="$HOME/.cache/lifeos"
CREDS_FILE="${LIFEOS_PG_CREDENTIALS:-$CACHE_ROOT/pg-p404.credentials}"
OWNER_FILE="$CACHE_ROOT/local-owner.env"
PG_BIN="${LIFEOS_PG_BIN:-/opt/homebrew/opt/postgresql@18/bin}"
PGDATA="${LIFEOS_PGDATA:-$CACHE_ROOT/pg-p404}"
PGLOG="$CACHE_ROOT/pg-p404.log"

log() { printf '[lifeos] %s\n' "$*"; }
fail() { printf '[lifeos] ERROR: %s\n' "$*" >&2; exit 1; }

EXPECTED_NODE="$(tr -d '[:space:]' <"$CALLER_ROOT/.nvmrc" 2>/dev/null || true)"
if [ -n "$EXPECTED_NODE" ] && [ -x "$HOME/.nvm/versions/node/v${EXPECTED_NODE}/bin/node" ]; then
  export PATH="$HOME/.nvm/versions/node/v${EXPECTED_NODE}/bin:$PATH"
fi

# Step 1: when invoked from the NAS canonical tree, sync and delegate to the runtime mirror.
if [ "$CALLER_ROOT" != "$(cd "$RUNTIME_DIR" 2>/dev/null && pwd -P || true)" ]; then
  log "同步源码到运行镜像 $RUNTIME_DIR ..."
  (cd "$CALLER_ROOT" && bash scripts/devbridge/devbridge.sh sync)
  if [ ! -d "$RUNTIME_DIR/node_modules" ]; then
    log "运行镜像尚未安装依赖，执行 DevBridge install（frozen lockfile）..."
    (cd "$CALLER_ROOT" && bash scripts/devbridge/devbridge.sh install)
  fi
  exec bash "$RUNTIME_DIR/scripts/dev/start-local.sh" "$@"
fi

ROOT="$RUNTIME_DIR"
cd "$ROOT"
[ -d node_modules ] || fail "运行镜像缺少 node_modules；请先在 NAS 源码目录执行 bash scripts/devbridge/devbridge.sh install"

# Step 2: database connection strings and local instance.
if [ -z "${LIFEOS_TEST_MIGRATOR_URL:-}" ] || [ -z "${LIFEOS_TEST_APP_URL:-}" ]; then
  [ -f "$CREDS_FILE" ] || fail "未找到本地数据库凭据文件：$CREDS_FILE"
  set -a
  # shellcheck disable=SC1090
  . "$CREDS_FILE"
  set +a
fi
MIGRATOR_URL="${LIFEOS_MIGRATOR_DATABASE_URL:-${LIFEOS_TEST_MIGRATOR_URL:-}}"
APP_URL="${LIFEOS_API_DATABASE_URL:-${LIFEOS_TEST_APP_URL:-}}"
[ -n "$MIGRATOR_URL" ] && [ -n "$APP_URL" ] || fail "缺少 LIFEOS_TEST_MIGRATOR_URL / LIFEOS_TEST_APP_URL"

PSQL="$PG_BIN/psql"
PG_ISREADY="$PG_BIN/pg_isready"
[ -x "$PSQL" ] || PSQL="$(command -v psql || true)"
[ -x "$PG_ISREADY" ] || PG_ISREADY="$(command -v pg_isready || true)"
[ -n "$PSQL" ] || fail "未找到 psql（需要本机 PostgreSQL 18）"
[ -n "$PG_ISREADY" ] || fail "未找到 pg_isready（需要本机 PostgreSQL 18）"

if ! "$PG_ISREADY" -h 127.0.0.1 -p 55432 >/dev/null 2>&1; then
  log "启动本机一次性 PostgreSQL 实例（${PGDATA}）..."
  [ -d "$PGDATA" ] || fail "未找到本机数据目录：$PGDATA"
  "$PG_BIN/pg_ctl" -D "$PGDATA" -l "$PGLOG" -o "-p 55432 -c listen_addresses=127.0.0.1" start >/dev/null
  for _ in $(seq 1 30); do
    if "$PG_ISREADY" -h 127.0.0.1 -p 55432 >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
  done
  "$PG_ISREADY" -h 127.0.0.1 -p 55432 >/dev/null 2>&1 || fail "PostgreSQL 启动失败，请查看 $PGLOG"
fi

# Step 3: reviewed SQL migrations (idempotent checks; no drizzle-kit).
has_core_table="$("$PSQL" "$MIGRATOR_URL" -tAc "select to_regclass('core.entry') is not null")"
if [ "$has_core_table" != "t" ]; then
  log "执行迁移 0005_core_schema.sql ..."
  "$PSQL" "$MIGRATOR_URL" -v ON_ERROR_STOP=1 -f packages/database/migrations/0005_core_schema.sql >/dev/null
fi
has_core_policy="$("$PSQL" "$MIGRATOR_URL" -tAc "select exists (select 1 from pg_policies where schemaname = 'core' and policyname = 'entry_select')")"
if [ "$has_core_policy" != "t" ]; then
  log "执行迁移 0006_core_rls.sql ..."
  "$PSQL" "$MIGRATOR_URL" -v ON_ERROR_STOP=1 -f packages/database/migrations/0006_core_rls.sql >/dev/null
fi

# Step 4: local Owner bootstrap (synthetic local development credential).
if [ -z "${LIFEOS_OWNER_PASSWORD:-}" ] && [ -f "$OWNER_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$OWNER_FILE"
  set +a
fi
OWNER_LOGIN="${LIFEOS_OWNER_LOGIN:-owner}"
OWNER_PASSWORD="${LIFEOS_OWNER_PASSWORD:-lifeos-local-demo-2026}"
OWNER_COUNT="$("$PSQL" "$MIGRATOR_URL" -tAc "select count(*) from iam.principal where principal_type = 'OWNER' and status = 'ACTIVE'")"
if [ "$OWNER_COUNT" = "0" ]; then
  log "初始化本地 Owner 与默认空间 ..."
  LIFEOS_BOOTSTRAP_DATABASE_URL="$MIGRATOR_URL" \
  LIFEOS_OWNER_LOGIN="$OWNER_LOGIN" \
  LIFEOS_OWNER_PASSWORD="$OWNER_PASSWORD" \
  LIFEOS_OWNER_DISPLAY_NAME="${LIFEOS_OWNER_DISPLAY_NAME:-Owner}" \
  LIFEOS_OWNER_WORKSPACE="${LIFEOS_OWNER_WORKSPACE:-个人空间}" \
  LIFEOS_OWNER_WORKSPACE_TYPE="PERSONAL" \
    node scripts/bootstrap-owner.mjs >/dev/null
  umask 077
  {
    printf 'export LIFEOS_OWNER_LOGIN=%q\n' "$OWNER_LOGIN"
    printf 'export LIFEOS_OWNER_PASSWORD=%q\n' "$OWNER_PASSWORD"
  } >"$OWNER_FILE"
  chmod 600 "$OWNER_FILE"
fi

# Step 5: synthetic demo data (skip if disabled or already populated).
if [ "${LIFEOS_SEED_DEMO:-true}" != "false" ]; then
  LIFEOS_API_DATABASE_URL="$APP_URL" \
  LIFEOS_MIGRATOR_DATABASE_URL="$MIGRATOR_URL" \
  LIFEOS_STORAGE_ROOT="${LIFEOS_STORAGE_ROOT:-$CACHE_ROOT/data/storage}" \
    node_modules/.bin/tsx scripts/seed-demo.ts || fail "演示数据初始化失败"
fi

# Step 6: start API and Web.
API_PORT="${API_PORT:-3100}"
WEB_PORT="${WEB_PORT:-5173}"
export LIFEOS_API_DATABASE_URL="$APP_URL"
export LIFEOS_COOKIE_SECURE="${LIFEOS_COOKIE_SECURE:-false}"
export API_HOST="127.0.0.1"
export API_PORT
export LIFEOS_STORAGE_ROOT="${LIFEOS_STORAGE_ROOT:-$CACHE_ROOT/data/storage}"
export NODE_ENV="development"

API_LOG="$CACHE_ROOT/api.log"
WEB_LOG="$CACHE_ROOT/web.log"

(
  cd apps/api
  ../../node_modules/.bin/tsx src/main.ts
) >"$API_LOG" 2>&1 &
API_PID=$!
(
  cd apps/web
  ../../node_modules/.bin/vite --host 127.0.0.1 --port "$WEB_PORT" --strictPort
) >"$WEB_LOG" 2>&1 &
WEB_PID=$!

cleanup() {
  trap - EXIT INT TERM
  kill "$API_PID" "$WEB_PID" 2>/dev/null || true
  wait "$API_PID" "$WEB_PID" 2>/dev/null || true
  log "已停止 API 与 Web 开发服务器（本机 PostgreSQL 实例保持运行）。"
}
trap cleanup EXIT INT TERM

API_READY=0
for _ in $(seq 1 60); do
  if ! kill -0 "$API_PID" 2>/dev/null; then
    printf '\n--- API log ---\n' >&2
    tail -n 30 "$API_LOG" >&2 || true
    fail "API 启动失败，日志见 $API_LOG"
  fi
  if curl -fsS "http://127.0.0.1:${API_PORT}/api/v1/health/live" >/dev/null 2>&1; then
    API_READY=1
    break
  fi
  sleep 0.5
done
if [ "$API_READY" != "1" ]; then
  tail -n 30 "$API_LOG" >&2 || true
  fail "API 未在预期时间内就绪，日志见 $API_LOG"
fi

cat <<INFO

  知生 · LifeOS 本地开发实例已启动
  ──────────────────────────────────────────────
  浏览器打开：  http://127.0.0.1:${WEB_PORT}
  登录名：      ${OWNER_LOGIN}
  登录密码：    ${OWNER_PASSWORD}
  当前空间：    ${LIFEOS_OWNER_WORKSPACE:-个人空间}（已预置合成演示数据）
  API 地址：    http://127.0.0.1:${API_PORT}/api/v1
  资料库目录：  ${LIFEOS_STORAGE_ROOT}
  日志：        ${API_LOG} / ${WEB_LOG}
  停止：        在此终端按 Ctrl+C
INFO
log "提示：以上密码仅用于本机一次性开发实例；如需自定义，可在首次启动前设置 LIFEOS_OWNER_PASSWORD。"

while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 1
done
fail "API 或 Web 进程已退出，请查看 ${API_LOG} 与 ${WEB_LOG}"
