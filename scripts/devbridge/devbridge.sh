#!/usr/bin/env bash
# LifeOS DevBridge
#
# One-way development bridge:
#   NAS canonical source  --->  Mac local runtime mirror
#
# The NAS directory is the only authoritative source tree. This script never
# copies files from the runtime back to the NAS. Dependencies are installed
# only inside the Mac local runtime mirror.
#
# Usage:
#   bash scripts/devbridge/devbridge.sh doctor
#   bash scripts/devbridge/devbridge.sh sync
#   bash scripts/devbridge/devbridge.sh install
#   bash scripts/devbridge/devbridge.sh check
#   bash scripts/devbridge/devbridge.sh test
#   bash scripts/devbridge/devbridge.sh status
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
ROOT_NAME="$(basename "$ROOT")"
PROJECT_MARKER=".lifeos-project-root"
PROJECT_MARKER_TEXT="知生 · LifeOS App"

HOME_REAL="$(cd "$HOME" && pwd -P)"
CACHE_ROOT="$HOME_REAL/.cache/lifeos"
RUNTIME_DIR="$CACHE_ROOT/runtime"
STORE_DIR="$CACHE_ROOT/pnpm-store"
LOCK_DIR="$CACHE_ROOT/devbridge.lock.d"
LAST_SYNC_FILE="$CACHE_ROOT/last-sync"
RUNTIME_MARKER=".lifeos-runtime-only"

LOCK_HELD=0
EXPECTED_NODE=""
EXPECTED_PNPM=""
SELECTED_NODE_BIN=""

log() { printf '[devbridge] %s\n' "$*"; }
ok() { printf '  [OK]   %s\n' "$*"; }
warn() { printf '  [WARN] %s\n' "$*"; }
err() { printf '  [FAIL] %s\n' "$*" >&2; }

fail() {
  err "$*"
  exit 1
}

release_lock() {
  if [ "$LOCK_HELD" = "1" ]; then
    rm -f "$LOCK_DIR/pid"
    rm -rf -- "$LOCK_DIR" 2>/dev/null || true
    LOCK_HELD=0
  fi
}

acquire_lock() {
  mkdir -p "$CACHE_ROOT" || fail "无法创建本地缓存目录: $CACHE_ROOT"
  if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    local holder=""
    if [ -f "$LOCK_DIR/pid" ]; then
      holder="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
    fi
    if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
      fail "已有 DevBridge 任务在运行 (pid=$holder)，拒绝并发执行。"
    fi
    # macOS has no flock(1); an atomic mkdir plus a live-pid check is the lock.
    warn "清理过期 DevBridge 锁 (pid=${holder:-unknown})"
    rm -rf -- "$LOCK_DIR" 2>/dev/null || fail "无法清理过期锁: $LOCK_DIR"
    mkdir "$LOCK_DIR" 2>/dev/null || fail "无法获取 DevBridge 锁: $LOCK_DIR"
  fi
  printf '%s\n' "$$" >"$LOCK_DIR/pid" || fail "无法写入锁文件。"
  LOCK_HELD=1
  trap 'release_lock' EXIT INT TERM
}

check_source_location() {
  if [ ! -d "$ROOT" ]; then
    err "源码目录不存在: $ROOT"
    return 1
  fi
  if [ "$ROOT_NAME" != "LifeOS_App" ]; then
    err "源码目录名称异常（应为 LifeOS_App）: $ROOT"
    return 1
  fi
  if [ ! -f "$ROOT/$PROJECT_MARKER" ]; then
    err "缺少项目标记 $PROJECT_MARKER，拒绝继续: $ROOT"
    return 1
  fi
  local marker_text
  marker_text="$(tr -d '\r\n' <"$ROOT/$PROJECT_MARKER")"
  if [ "$marker_text" != "$PROJECT_MARKER_TEXT" ]; then
    err "项目标记内容不匹配，拒绝继续: $ROOT/$PROJECT_MARKER"
    return 1
  fi
  return 0
}

nfs_source_of() {
  df -P "$1" 2>/dev/null | awk 'NR==2 {print $1}'
}

check_nas_mount() {
  local fs
  fs="$(nfs_source_of "$ROOT")"
  case "$fs" in
    /*)
      err "源码路径不在 NFS 挂载上 (filesystem=$fs)。"
      return 1
      ;;
    *:*)
      if [ -r "$ROOT" ] && [ -x "$ROOT" ]; then
        return 0
      fi
      err "NFS 挂载不可读: $ROOT"
      return 1
      ;;
    *)
      err "无法确认 NAS NFS 挂载 (filesystem=${fs:-unknown})。"
      return 1
      ;;
  esac
}

read_expected_versions() {
  if [ ! -f "$ROOT/.nvmrc" ]; then
    fail "缺少 .nvmrc"
  fi
  EXPECTED_NODE="$(tr -d '[:space:]' <"$ROOT/.nvmrc" | sed 's/^v//')"
  if [ -z "$EXPECTED_NODE" ]; then
    fail ".nvmrc 未声明 Node 版本"
  fi
  if [ ! -f "$ROOT/package.json" ]; then
    fail "缺少 package.json"
  fi
  EXPECTED_PNPM="$(
    sed -n 's/.*"packageManager"[[:space:]]*:[[:space:]]*"pnpm@\([^"]*\)".*/\1/p' \
      "$ROOT/package.json" | head -n 1
  )"
  if [ -z "$EXPECTED_PNPM" ]; then
    fail "package.json 未声明 pnpm packageManager"
  fi
}

select_node_bin() {
  local nvm_bin="${NVM_DIR:-$HOME/.nvm}/versions/node/v${EXPECTED_NODE}/bin"
  if [ -x "$nvm_bin/node" ]; then
    SELECTED_NODE_BIN="$nvm_bin"
    return 0
  fi
  local current_node
  current_node="$(command -v node 2>/dev/null || true)"
  if [ -n "$current_node" ]; then
    local current_version
    current_version="$("$current_node" -v 2>/dev/null | sed 's/^v//')"
    if [ "$current_version" = "$EXPECTED_NODE" ]; then
      SELECTED_NODE_BIN="$(cd "$(dirname "$current_node")" && pwd -P)"
      return 0
    fi
  fi
  return 1
}

resolve_toolchain() {
  read_expected_versions
  if ! select_node_bin; then
    fail "未找到符合 .nvmrc 的 Node v${EXPECTED_NODE}（已检查 nvm 与当前 PATH）。"
  fi
  export PATH="$SELECTED_NODE_BIN:$PATH"
  local node_version
  node_version="$(node -v 2>/dev/null | sed 's/^v//')"
  if [ "$node_version" != "$EXPECTED_NODE" ]; then
    fail "Node 版本不匹配: 期望 $EXPECTED_NODE，实际 ${node_version:-unknown}"
  fi
  if ! command -v pnpm >/dev/null 2>&1; then
    fail "未找到 pnpm（期望 pnpm@$EXPECTED_PNPM）"
  fi
  local pnpm_version
  pnpm_version="$(pnpm --version 2>/dev/null | tr -d '\r')"
  if [ "$pnpm_version" != "$EXPECTED_PNPM" ]; then
    fail "pnpm 版本不匹配: 期望 $EXPECTED_PNPM，实际 ${pnpm_version:-unknown}"
  fi
}

check_runtime_directory() {
  if [ -L "$RUNTIME_DIR" ]; then
    fail "运行镜像目录不能是符号链接: $RUNTIME_DIR"
  fi
  mkdir -p "$RUNTIME_DIR" || fail "无法创建运行镜像目录: $RUNTIME_DIR"
  local resolved
  resolved="$(cd "$RUNTIME_DIR" && pwd -P)"
  if [ "$resolved" != "$RUNTIME_DIR" ]; then
    fail "运行镜像目录解析异常: $resolved (期望 $RUNTIME_DIR)"
  fi
  if [ ! -f "$RUNTIME_DIR/$RUNTIME_MARKER" ]; then
    if [ -n "$(ls -A "$RUNTIME_DIR" 2>/dev/null)" ] && [ ! -f "$RUNTIME_DIR/package.json" ]; then
      fail "目标目录非空且无法识别为 LifeOS runtime: $RUNTIME_DIR"
    fi
    if [ -f "$RUNTIME_DIR/package.json" ] && ! grep -q '"name"[[:space:]]*:[[:space:]]*"lifeos-root"' "$RUNTIME_DIR/package.json"; then
      fail "目标目录的 package.json 不属于 LifeOS runtime: $RUNTIME_DIR"
    fi
    : >"$RUNTIME_DIR/$RUNTIME_MARKER" || fail "无法写入运行镜像标记。"
  fi
}

sync_files() {
  check_nas_mount || fail "NAS 未挂载或不可用，已停止同步。"
  check_source_location || exit 1
  check_runtime_directory
  local rsync_bin="${LIFEOS_RSYNC:-/usr/bin/rsync}"
  if [ ! -x "$rsync_bin" ]; then
    fail "未找到 rsync: $rsync_bin"
  fi

  # One-way only: "$ROOT/" -> "$RUNTIME_DIR/". Never the reverse.
  # Excluded paths are protected from --delete (without --delete-excluded),
  # so runtime node_modules and the runtime marker are never removed.
  "$rsync_bin" -a --delete \
    --include='.env.example' \
    --exclude='.git/' \
    --exclude='node_modules/' \
    --exclude='node_modules.failed.*/' \
    --exclude='.pnpm-store/' \
    --exclude='.env' \
    --exclude='.env.*' \
    --exclude='secrets/' \
    --exclude='*.pem' \
    --exclude='*.key' \
    --exclude='*.p12' \
    --exclude='*.pfx' \
    --exclude='data/' \
    --exclude='vault/' \
    --exclude='backups/' \
    --exclude='exports/' \
    --exclude='logs/' \
    --exclude='*.log' \
    --exclude='dist/' \
    --exclude='coverage/' \
    --exclude='.vite/' \
    --exclude='.cache/' \
    --exclude='test-results/' \
    --exclude='.DS_Store' \
    --exclude='._*' \
    --exclude='.AppleDouble/' \
    --exclude='.lifeos-nfs-check.*' \
    --exclude="$RUNTIME_MARKER" \
    "$ROOT/" "$RUNTIME_DIR/" || fail "rsync 同步失败。"

  mkdir -p "$CACHE_ROOT"
  date '+%Y-%m-%d %H:%M:%S' >"$LAST_SYNC_FILE" 2>/dev/null || true
  log "已单向同步 NAS -> Mac runtime"
}

current_workspace_count() {
  local count=0
  local f
  for f in "$ROOT"/apps/*/package.json "$ROOT"/packages/*/package.json; do
    if [ -f "$f" ]; then
      count=$((count + 1))
    fi
  done
  printf '%s' "$count"
}

cmd_doctor() {
  local failed=0
  log "DevBridge doctor"
  printf '  源码目录: %s\n' "$ROOT"
  printf '  运行镜像: %s\n' "$RUNTIME_DIR"
  printf '  pnpm 缓存: %s\n' "$STORE_DIR"

  if check_nas_mount; then
    ok "NAS NFS 挂载正常 ($(nfs_source_of "$ROOT"))"
  else
    failed=1
  fi

  if check_source_location; then
    ok "项目标记有效 ($PROJECT_MARKER)"
  else
    failed=1
  fi

  if [ -w "$ROOT" ]; then
    ok "源码目录可写"
  else
    err "源码目录不可写（可能 NFS 只读或断连）"
    failed=1
  fi

  read_expected_versions
  printf '  期望 Node: %s (来自 .nvmrc)\n' "$EXPECTED_NODE"
  printf '  期望 pnpm: %s (来自 packageManager)\n' "$EXPECTED_PNPM"
  if select_node_bin; then
    export PATH="$SELECTED_NODE_BIN:$PATH"
    local node_version pnpm_version
    node_version="$(node -v 2>/dev/null | sed 's/^v//')"
    if [ "$node_version" = "$EXPECTED_NODE" ]; then
      ok "Node 版本匹配: v$node_version"
    else
      err "Node 版本不匹配: 期望 $EXPECTED_NODE，实际 ${node_version:-unknown}"
      failed=1
    fi
    if command -v pnpm >/dev/null 2>&1; then
      pnpm_version="$(pnpm --version 2>/dev/null | tr -d '\r')"
      if [ "$pnpm_version" = "$EXPECTED_PNPM" ]; then
        ok "pnpm 版本匹配: $pnpm_version"
      else
        err "pnpm 版本不匹配: 期望 $EXPECTED_PNPM，实际 ${pnpm_version:-unknown}"
        failed=1
      fi
    else
      err "未找到 pnpm"
      failed=1
    fi
  else
    err "未找到符合 .nvmrc 的 Node v${EXPECTED_NODE}"
    failed=1
  fi

  if [ -d "$CACHE_ROOT" ] && [ -w "$CACHE_ROOT" ]; then
    ok "Mac 本地缓存目录可用: $CACHE_ROOT"
  else
    err "Mac 本地缓存目录不可用: $CACHE_ROOT"
    failed=1
  fi

  if [ -d "$RUNTIME_DIR" ]; then
    if [ -f "$RUNTIME_DIR/$RUNTIME_MARKER" ]; then
      ok "运行镜像已初始化: $RUNTIME_DIR"
    else
      warn "运行镜像存在但缺少标记: $RUNTIME_DIR"
    fi
    if [ -d "$RUNTIME_DIR/node_modules" ]; then
      ok "运行镜像已安装依赖 (node_modules 存在)"
    else
      warn "运行镜像尚未安装依赖（可执行 install）"
    fi
  else
    warn "运行镜像尚未创建（首次 sync/install 会创建）"
  fi

  local available_kb
  available_kb="$(df -Pk "$HOME" 2>/dev/null | awk 'NR==2 {print $4}')"
  printf '  本地可用空间: %s KB\n' "${available_kb:-unknown}"
  printf '  登记工作空间: %s / 11\n' "$(current_workspace_count)"

  if [ "$failed" = "0" ]; then
    log "doctor 通过"
  else
    log "doctor 发现以上问题"
  fi
  return "$failed"
}

cmd_status() {
  log "DevBridge status"
  printf '  源码目录: %s\n' "$ROOT"
  if check_nas_mount; then
    printf '  挂载: NFS (%s)\n' "$(nfs_source_of "$ROOT")"
  else
    printf '  挂载: 异常\n'
  fi
  printf '  项目标记: %s\n' "$([ -f "$ROOT/$PROJECT_MARKER" ] && echo 存在 || echo 缺失)"
  if command -v git >/dev/null 2>&1 && [ -d "$ROOT/.git" ]; then
    local branch dirty
    branch="$(git -C "$ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
    dirty="$(git -C "$ROOT" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
    printf '  Git: 分支 %s，工作树变更 %s 项\n' "$branch" "$dirty"
  fi
  printf '  工作空间包配置: %s / 11\n' "$(current_workspace_count)"

  printf '  运行镜像: %s\n' "$RUNTIME_DIR"
  if [ -d "$RUNTIME_DIR" ]; then
    printf '    标记文件: %s\n' "$([ -f "$RUNTIME_DIR/$RUNTIME_MARKER" ] && echo 存在 || echo 缺失)"
    printf '    node_modules: %s\n' "$([ -d "$RUNTIME_DIR/node_modules" ] && echo 存在 || echo 缺失)"
    if [ -f "$RUNTIME_DIR/pnpm-lock.yaml" ] && [ -f "$ROOT/pnpm-lock.yaml" ]; then
      if cmp -s "$ROOT/pnpm-lock.yaml" "$RUNTIME_DIR/pnpm-lock.yaml"; then
        printf '    锁文件: 与 NAS 一致\n'
      else
        printf '    锁文件: 与 NAS 不一致（需 sync）\n'
      fi
    fi
    if [ -f "$LAST_SYNC_FILE" ]; then
      printf '    最近同步: %s\n' "$(cat "$LAST_SYNC_FILE")"
    else
      printf '    最近同步: 无记录\n'
    fi
  else
    printf '    尚未创建\n'
  fi
  printf '  pnpm 缓存: %s (%s)\n' "$STORE_DIR" "$([ -d "$STORE_DIR" ] && echo 存在 || echo 缺失)"

  read_expected_versions
  printf '  期望版本: Node %s / pnpm %s\n' "$EXPECTED_NODE" "$EXPECTED_PNPM"
  if select_node_bin; then
    printf '  检测 Node: v%s (%s)\n' "$("$SELECTED_NODE_BIN/node" -v 2>/dev/null | sed 's/^v//')" "$SELECTED_NODE_BIN"
    if [ -x "$SELECTED_NODE_BIN/pnpm" ]; then
      printf '  检测 pnpm: %s\n' "$("$SELECTED_NODE_BIN/pnpm" --version 2>/dev/null | tr -d '\r')"
    else
      printf '  检测 pnpm: 未在该 Node 目录找到\n'
    fi
  else
    printf '  检测 Node: 未找到匹配版本\n'
  fi
}

cmd_sync() {
  resolve_toolchain
  sync_files
}

cmd_install() {
  resolve_toolchain
  # Validate the runtime target before syncing or installing.
  check_nas_mount || fail "NAS 未挂载，拒绝 install。"
  check_source_location || exit 1
  check_runtime_directory
  sync_files
  mkdir -p "$STORE_DIR" || fail "无法创建 pnpm 缓存目录: $STORE_DIR"
  log "在 Mac 本地 runtime 安装依赖（frozen lockfile）"
  (
    cd "$RUNTIME_DIR" || exit 1
    pnpm install --frozen-lockfile --store-dir "$STORE_DIR"
  ) || fail "依赖安装失败（若锁文件已变更，请先在 NAS 源码中更新并审阅 pnpm-lock.yaml）。"
  log "install 完成"
}

cmd_check() {
  resolve_toolchain
  sync_files
  log "执行全工作空间 typecheck"
  (
    cd "$RUNTIME_DIR" || exit 1
    pnpm typecheck
  ) || fail "typecheck 失败"
  log "check 完成"
}

cmd_test() {
  resolve_toolchain
  sync_files
  log "执行 Vitest 单元测试"
  (
    cd "$RUNTIME_DIR" || exit 1
    pnpm test
  ) || fail "单元测试失败"
  log "test 完成"
}

usage() {
  cat <<'USAGE'
Usage: bash scripts/devbridge/devbridge.sh <command>

Commands:
  doctor    检查 NAS 挂载、项目标记、Node、pnpm 与本地空间
  sync      NAS -> Mac 单向增量同步（不覆盖 runtime node_modules）
  install   同步后在 Mac 本地 runtime 安装依赖（frozen lockfile）
  check     同步后执行全工作空间 typecheck
  test      同步后执行 Vitest 单元测试
  status    展示源码与运行镜像状态
USAGE
}

main() {
  local command="${1:-}"
  case "$command" in
    doctor)
      cmd_doctor
      ;;
    sync)
      acquire_lock
      cmd_sync
      ;;
    install)
      acquire_lock
      cmd_install
      ;;
    check)
      acquire_lock
      cmd_check
      ;;
    test)
      acquire_lock
      cmd_test
      ;;
    status)
      cmd_status
      ;;
    *)
      usage
      exit 1
      ;;
  esac
}

main "$@"
