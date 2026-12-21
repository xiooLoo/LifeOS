# 在 NAS NFS 源码目录中开发

## 规范位置

`nfs://极空间.local/极空间-个人/sata12-15193404196/A-创意&软件系统/LifeOS系统/LifeOS_App`

该目录是唯一规范源码工作区。Mac 作为编辑器、终端和运行时主机。

## NFS 开发风险

NFS 适合集中保存源码，但与本机 APFS 相比，可能出现：
- 小文件大量读写和 Git 操作延迟；
- 文件监控事件不完整，Vite HMR 不触发；
- 网络抖动时文件写入/rename 中断；
- 多个 Agent 同时修改工作树造成冲突；
- `node_modules` 小文件访问较慢。

因此：
1. Vite 使用 polling watcher。
2. 不在 NFS 断连时继续执行 Git 写操作。
3. 一次只允许一个 Agent 修改同一工作树。
4. 及时提交小粒度 commit。
5. pnpm store、临时缓存和日志优先放 Mac 本机；它们不是规范源码。
6. `node_modules` 是可重建产物，不提交 Git；是否放在 NFS 或外置本机目录，待首次安装性能实测后决定。
7. 不将数据库数据目录、NAS 容器卷或备份目录放进源码仓库。

## 建议的 Mac 工作流程

- Finder 连接 NAS NFS 后，在 VS Code / Cursor / Codex 中打开 `LifeOS_App`。
- 终端确认当前目录确实位于 NFS 挂载点。
- `git status` 正常后再编辑。
- 变更完成先看 `git diff`，再提交。
- 开发服务器仅监听 `127.0.0.1`。
- 如果 HMR 不稳定，先检查 NFS 挂载和 polling，不要直接把源码复制到另一个本地目录作为长期主仓库。

## 当前阶段禁止

- 不执行 `pnpm install`，直到 Owner 明确批准。
- 不执行 `pnpm build`、`docker compose up` 或数据库迁移。
- 不创建 NAS 容器或持久化数据卷。
