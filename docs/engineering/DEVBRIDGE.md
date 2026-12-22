# 知生 · LifeOS — DevBridge 开发桥

**状态：** 已实现并通过本地验证（2026-12-22）

## 1. 模型

```text
NAS 唯一规范源码 (LifeOS_App)
        │  rsync 单向增量同步（NAS → Mac）
        ▼
Mac 本地运行镜像 ($HOME/.cache/lifeos/runtime)
        │  pnpm install / typecheck / vitest
        ▼
本地验证结果（不反写源码）
```

规则：

- 所有源码编辑只在 NAS 规范源码目录进行。
- `runtime` 是可重建运行镜像，不是第二份规范源码，禁止从 runtime 反向同步或复制回 NAS。
- 依赖安装只允许在 Mac 本地 `runtime` 执行。
- `node_modules` 不参与同步；NAS 上遗留的 `node_modules`、`node_modules.failed.*` 仅作历史残留，不删除、不参与构建。
- 锁文件 `pnpm-lock.yaml` 属于源码，变更必须在 NAS 源码中完成并审阅；`install` 使用 `--frozen-lockfile`，锁文件过期会失败而不是静默改锁。

## 2. 固定路径

| 用途 | 路径 |
|---|---|
| 唯一源码 | `.../LifeOS系统/LifeOS_App`（极空间 NFS 挂载） |
| 运行镜像 | `$HOME/.cache/lifeos/runtime` |
| pnpm store | `$HOME/.cache/lifeos/pnpm-store` |
| 并发锁 | `$HOME/.cache/lifeos/devbridge.lock.d`（原子 `mkdir`） |
| 最近同步时间 | `$HOME/.cache/lifeos/last-sync` |

## 3. 命令

在 NAS 源码目录执行：

```bash
bash scripts/devbridge/devbridge.sh doctor
bash scripts/devbridge/devbridge.sh sync
bash scripts/devbridge/devbridge.sh install
bash scripts/devbridge/devbridge.sh check
bash scripts/devbridge/devbridge.sh test
bash scripts/devbridge/devbridge.sh status
```

| 命令 | 行为 |
|---|---|
| `doctor` | 检查 NFS 挂载、项目标记、Node、pnpm、本地缓存目录、runtime 状态 |
| `sync` | NAS → runtime 单向增量同步（`rsync -a --delete`，排除项受保护） |
| `install` | 同步后在 runtime 执行 `pnpm install --frozen-lockfile` |
| `check` | 同步后在 runtime 执行 `pnpm typecheck`（11 个工作空间 + 测试配置） |
| `test` | 同步后在 runtime 执行 `pnpm test`（Vitest） |
| `status` | 展示源码、Git、runtime、锁文件与工具链状态 |

## 4. 自动版本识别与校验

- Node 版本从仓库根 `.nvmrc` 读取（当前 `26.15.1`）；优先使用 `$NVM_DIR/versions/node/v<version>/bin`，否则校验当前 PATH 中的 `node`。
- pnpm 版本从根 `package.json` 的 `packageManager` 字段读取（当前 `pnpm@12.30.1`）。
- 版本不一致立即失败并给出期望值/实际值；不会静默使用错误版本。
- `package.json` 的 `engines` 仍作为仓库声明范围保留；DevBridge 以 `.nvmrc` 与 `packageManager` 做精确校验。

## 5. 安全防护

1. **NFS 未挂载保护**：通过 `df -P` 检查源码所在文件系统必须为非本地设备（包含 `host:` 的 NFS 源）。本地磁盘或未挂载路径直接拒绝 `sync`/`install`/`check`/`test`。
2. **项目标记保护**：要求源码目录名为 `LifeOS_App`，且 `.lifeos-project-root` 存在并匹配 `知生 · LifeOS App`。
3. **目标目录保护**：runtime 必须是 `$HOME/.cache/lifeos/runtime` 的普通目录（拒绝符号链接与解析路径不一致），且目录非空时必须带 `.lifeos-runtime-only` 标记或为可识别的 LifeOS runtime；否则拒绝同步。
4. **并发锁**：使用原子 `mkdir` 锁目录 + `pid` 文件；macOS 无 Linux `flock`，因此不依赖 `flock`。发现存活进程直接拒绝并发；仅当持有者进程不存在时清理过期锁。`trap` 在退出/中断时释放。
5. **单向同步**：`rsync` 源固定为 NAS 根，目标固定为 runtime；脚本内不存在反向拷贝路径。
6. **隔离排除项**：`.git/`、`node_modules/`、`node_modules.failed.*/`、`.env`、`.env.*`（保留 `.env.example`）、`secrets/`、`*.pem/key/p12/pfx`、`data/`、`vault/`、`backups/`、`exports/`、`logs/`、构建产物、`.DS_Store`/`._*`、`.lifeos-runtime-only`、`.lifeos-nfs-check.*`。
7. **不删除 runtime 依赖**：被 `--exclude` 的路径不会在 `--delete` 中被删除（未使用 `--delete-excluded`），因此同步不会清空 `runtime/node_modules`。

## 6. 锁文件变更流程

pnpm 11/12 的 workspace 配置下，直接改动 `package.json` 依赖或 workspace 成员会改变 importer：

1. 在 NAS 源码修改 `package.json` / `pnpm-workspace.yaml`；
2. 在 NAS 源码执行仅锁文件更新（需要已安装的 Node 26 / pnpm 12）：

```bash
export PATH="$HOME/.nvm/versions/node/v26.15.1/bin:$PATH"
pnpm install --lockfile-only --ignore-scripts --offline \
  --store-dir "$HOME/.cache/lifeos/pnpm-store"
```

3. 审阅 `git diff pnpm-lock.yaml`（当前仓库尚未把锁文件纳入提交，注意保留）；
4. 执行 `bash scripts/devbridge/devbridge.sh install` 在 runtime 安装。

说明：pnpm 12 默认阻止依赖生命周期脚本。项目在 `pnpm-workspace.yaml` 中仅批准 `esbuild`（Vite/Vitest/tsx 所需）；其他依赖若出现构建脚本审批提示，应先评审再决定，不得直接 `--dangerously-allow-all-builds`。

## 7. 故障排查

- `NAS 未挂载或不可用`：在 Finder 重新连接极空间 NFS，确认 `mount | grep nfs` 与 `df -P <源码路径>`。
- `Node/pnpm 版本不匹配`：确认 `~/.nvm/versions/node/26.15.1/bin` 存在；DevBridge 会自动加入 PATH，不依赖当前终端默认 Node。
- `已有 DevBridge 任务在运行`：确认没有其他 `check/test/install` 在运行；若持有进程已不存在，脚本会自动清理过期锁。
- `ERR_PNPM_OUTDATED_LOCKFILE`：按第 6 节在 NAS 更新并审阅锁文件，然后重新 `install`。
