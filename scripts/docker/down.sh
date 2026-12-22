#!/usr/bin/env bash
# Stop the LifeOS local Docker deployment.
# Pass --reset to also remove the PostgreSQL and vault named volumes
# (destroys all local Docker deployment data; next start re-initializes).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CALLER_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
RUNTIME_DIR="$HOME/.cache/lifeos/runtime"
ENV_FILE="${LIFEOS_DOCKER_ENV_FILE:-$HOME/.cache/lifeos/docker.env}"

if [ "$CALLER_ROOT" != "$(cd "$RUNTIME_DIR" 2>/dev/null && pwd -P || true)" ]; then
  exec bash "$RUNTIME_DIR/scripts/docker/down.sh" "$@"
fi

ROOT="$RUNTIME_DIR"
cd "$ROOT"

if [ ! -f "$ENV_FILE" ]; then
  echo "[lifeos-docker] 未找到 ${ENV_FILE}，没有可停止的本地 Docker 部署。"
  exit 0
fi

if [ "${1:-}" = "--reset" ]; then
  docker compose -p lifeos-local \
    -f "$ROOT/infrastructure/compose/docker-compose.yml" \
    --env-file "$ENV_FILE" down --volumes --remove-orphans
  echo "[lifeos-docker] 已停止并删除容器、网络、数据卷（lifeos-local-pgdata / lifeos-local-storage）。"
else
  docker compose -p lifeos-local \
    -f "$ROOT/infrastructure/compose/docker-compose.yml" \
    --env-file "$ENV_FILE" down --remove-orphans
  echo "[lifeos-docker] 已停止本地 Docker 部署（数据卷保留）。"
fi
