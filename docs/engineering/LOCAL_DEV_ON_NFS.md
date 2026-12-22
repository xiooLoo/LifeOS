# 在 NAS NFS 源码目录中开发

**更新于：** 2026-12-22

## 规范位置

`nfs://极空间.local/极空间-个人/sata12-15193404196/A-创意&软件系统/LifeOS系统/LifeOS_App`

该目录是唯一规范源码工作区。Mac 作为编辑器、终端和运行时主机；运行镜像位于 `$HOME/.cache/lifeos/runtime`。

## 工作模型（DevBridge）

```text
在 NAS 源码编辑
   → bash scripts/devbridge/devbridge.sh check / test
   → 脚本自动 doctor 校验并 rsync 单向同步到 Mac runtime
   → 在 runtime 安装依赖 / typecheck / vitest
   → 结果返回终端，不反写源码
```

- 依赖安装只在 Mac runtime 执行（`devbridge.sh install`）；NAS 上历史遗留的 `node_modules`、`node_modules.failed.*` 不删除、不参与运行。
- `runtime` 可随时重建，不是第二个源码仓库；禁止从 runtime 反向复制文件覆盖 NAS。
- 锁文件变更只能在 NAS 源码中管理（`pnpm install --lockfile-only`，审阅后 `install`）。

## NFS 开发风险与纪律

NFS 与本地 APFS 相比，可能出现小文件读写与 Git 操作延迟、文件监控事件缺失、网络抖动导致写入/rename 中断、多 Agent 同时改工作树冲突。

1. Vite 使用 polling watcher；DevBridge 通过 `rsync` 快照到本地 runtime 运行检查与测试，避免在 NFS 上直接执行大量依赖解析。
2. 不在 NFS 断连时继续同步或执行 Git 写操作；`devbridge.sh` 会在 `df` 显示源码不在 NFS 挂载时直接拒绝同步。
3. 同一时间只允许一个 DevBridge 任务（`mkdir` 锁 + `pid` 检查）；macOS 不依赖 Linux `flock`。
4. 编辑前确认 NAS 挂载正常；完成修改后查看 `git diff`，小粒度提交由 Owner 决定。
5. 不把临时缓存、`node_modules`、日志、构建产物、`.env`、密钥、私人数据纳入 Git 或同步。
6. 不把数据库数据目录、NAS 容器卷或备份目录放进源码仓库。
7. 发现 NFS 超时、只读、文件锁或 rename 异常时立即停止写操作并检查挂载。

## 建议日常流程

```bash
# 1. 环境自检（NAS 挂载、标记、Node/pnpm、runtime）
bash scripts/devbridge/devbridge.sh doctor

# 2. 编辑源码（仅在 NAS 源码目录）

# 3. 同步并执行类型检查（11 个工作空间 + 测试配置）
bash scripts/devbridge/devbridge.sh check

# 4. 同步并执行单元测试
bash scripts/devbridge/devbridge.sh test

# 5. 依赖变更时（先更新并审阅 pnpm-lock.yaml）
bash scripts/devbridge/devbridge.sh install
```

开发服务器仅监听 `127.0.0.1`，且需要手动在前台启动；本阶段未要求启动或验证开发服务器。

## 当前阶段禁止

- 不执行 `pnpm build`、打包、生产构建；
- 不执行 `docker compose up/down`、容器修改或部署；
- 不连接生产数据库，不执行数据库迁移；
- 不修改或重启 NAS 上的其他服务；
- 不删除 NAS 上遗留的 `node_modules` / `node_modules.failed.*`；
- 不自动 Git commit / push；
- 不从 runtime 反向同步源码。
