#!/usr/bin/env bash
# Runs integration tests against a throwaway database created for this run.
#
# Safety:
#   * Only targets the local disposable PostgreSQL instance (loopback, port 55432).
#   * Creates a unique database named lifeos_test_<run> owned by lifeos_migrator,
#     applies reviewed migrations there, inserts a run marker row, runs Vitest,
#     then drops that database. Existing databases (demo or otherwise) are never
#     cleared, migrated, or otherwise modified.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CALLER_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
RUNTIME_DIR="$HOME/.cache/lifeos/runtime"
CACHE_ROOT="$HOME/.cache/lifeos"
CREDS_FILE="${LIFEOS_PG_CREDENTIALS:-$CACHE_ROOT/pg-p404.credentials}"

log() { printf '[lifeos-test] %s\n' "$*"; }
fail() { printf '[lifeos-test] ERROR: %s\n' "$*" >&2; exit 1; }

EXPECTED_NODE="$(tr -d '[:space:]' <"$CALLER_ROOT/.nvmrc" 2>/dev/null || true)"
if [ -n "$EXPECTED_NODE" ] && [ -x "$HOME/.nvm/versions/node/v${EXPECTED_NODE}/bin/node" ]; then
  export PATH="$HOME/.nvm/versions/node/v${EXPECTED_NODE}/bin:$PATH"
fi

if [ "$CALLER_ROOT" != "$(cd "$RUNTIME_DIR" 2>/dev/null && pwd -P || true)" ]; then
  log "同步源码到运行镜像并转交 runtime 执行 ..."
  (cd "$CALLER_ROOT" && bash scripts/devbridge/devbridge.sh sync)
  exec bash "$RUNTIME_DIR/scripts/test/run-integration.sh" "$@"
fi

cd "$RUNTIME_DIR"
[ -d node_modules ] || fail "运行镜像缺少 node_modules；请先执行 bash scripts/devbridge/devbridge.sh install"

if [ -z "${LIFEOS_TEST_MIGRATOR_URL:-}" ] || [ -z "${LIFEOS_TEST_APP_URL:-}" ]; then
  [ -f "$CREDS_FILE" ] || fail "未找到本地数据库凭据文件：$CREDS_FILE"
  set -a
  # shellcheck disable=SC1090
  . "$CREDS_FILE"
  set +a
fi
[ -n "${LIFEOS_TEST_MIGRATOR_URL:-}" ] || fail "缺少 LIFEOS_TEST_MIGRATOR_URL"
[ -n "${LIFEOS_TEST_APP_URL:-}" ] || fail "缺少 LIFEOS_TEST_APP_URL"

exec node scripts/test/run-integration.mjs "$@"
