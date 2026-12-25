# W1 预检报告与运行库写入可行性结论

- **日期：** 2026-12-24
- **状态：** 只读预检已完成；**未对任何运行库执行迁移或写入**
- **目标：** 回答「能否写入 NAS `lifeos` Compose 运行库」
- **结论：** **暂不能写入运行库**。W1 只读预检脚本与 0007/0008/0009 草案已在本机一次性合成库通过语法与事务内预演；但缺少运行库授权连接通道、运行库实际状态与备份确认，且 `lifeos_worker` 角色与 ADR 批准尚未完成。

## 1. 实际执行与结果

### 1.1 环境与 NFS（只读）

| 检查项 | 结果 |
|---|---|
| NFS 挂载 | `极空间.local:/极空间-个人` → `.../ZSPACE`，存在且可写（`PROJECT_DIR_WRITABLE=yes`） |
| 本机 PostgreSQL | `/opt/homebrew/opt/postgresql@18`，实例 `$HOME/.cache/lifeos/pg-p404` 原为停止状态，已启动；`127.0.0.1:55432 - accepting connections` |
| 本机 Docker | `docker` 不在 PATH，无 `/Applications/Docker.app`；本机无法访问任何 Docker 运行库 |
| 本地实例对象 | 库 `lifeos_p404_dev`、`postgres`；角色 `lifeos_app`、`lifeos_migrator`；schema `core`、`iam`、`public` |

### 1.2 只读预检 SQL（目标：`lifeos_p404_dev` 合成基线库，PostgreSQL 18）

| 脚本 | 结果 | 关键数值 |
|---|---|---|
| `WB-R1-0007_precheck.sql` | 通过，退出码 0 | 跨空间 `document_version` = 0；`versions_ahead_of_current` = 0；`documents_missing_current_version_row` = 0 |
| `WB-R2-0008_precheck.sql` | 通过（`BEGIN READ ONLY` … `COMMIT`），退出码 0 | `core.entry` / `core.document` / `core.document_version` / `core.audit_log` 均 0 行；时间不变量违规 = 0；缺失当前版本 = 0；孤儿版本 = 0；跨空间版本 = 0；预期映射数全为 0 |

> 该库为合成空库，结果仅证明预检脚本与 `0001–0006` schema 兼容，**不代表 NAS 运行库的数据状态**。

### 1.3 迁移草案事务内预演（未提交，回滚验证）

在单个事务中依次执行 `WB-R1-0007_document_workspace_fk.draft.sql`、`WB-R2-0008_entity_event_source_revision.draft.sql`、`WB-R2-0008_rls.draft.sql`、`WB-R2-0009_ops_job_outbox.draft.sql`，末尾 `ROLLBACK;`：

- **退出码 0**：四份草案语法、约束、RLS 策略与 `lifeos_app` 授权在 PostgreSQL 18 上可成功解析执行。
- 追加 `WB-R2-0009_rls.draft.sql` 后失败：`ERROR: role "lifeos_worker" does not exist`（退出码 3），事务自动回滚。
- 预演后复核：schema 仍为 `core/iam/public`，`core` 表仍为 `audit_log/document/document_version/entry`，角色仍为 `lifeos_app/lifeos_migrator`；**零残留变更**。

## 2. 运行库写入的阻断项

| # | 阻断项 | 说明 | 解除条件 |
|---|---|---|---|
| 1 | 无运行库连接通道 | 本机无 Docker CLI；按 `AGENTS.md` 禁止未授权连接/探测 NAS 容器与服务 | Owner 明确授权连接方式，或由 Owner 在 NAS `lifeos` 容器内执行只读预检并回传结果 |
| 2 | 无凭据且不得读取密钥 | 项目禁止读取 `.env`、口令、API Key；`$HOME/.cache/lifeos/docker.env` 未读取 | 通过受控安全通道提供最小权限只读角色，不落盘、不进日志 |
| 3 | 运行库状态未知 | 未知 `lifeos` Compose 实际迁移版本、行数、跨空间异常、卷位置 | 取得运行库只读预检结果（`0007`/`0008` 两份脚本） |
| 4 | 无备份确认 | 写入前须确认存在可恢复备份；禁止 `down -v` / `--volumes` / `--reset` 回滚 | Owner 确认备份位置、时间与恢复演练状态 |
| 5 | `lifeos_worker` 角色缺失 | `0009_rls.draft.sql` 依赖该角色，已在预演中确证 | 部署层 provision 最小权限角色并评审 |
| 6 | ADR 未批准、迁移未正式编号 | ADR-018/019/020 为 PROPOSED；草案需重新编号并经审阅 | Owner 批准 ADR 与映射决策，正式迁移入 `packages/database/migrations/` |

## 3. 结论与建议路径

**结论：目前不能写入 NAS `lifeos` 运行库；但 W1 技术预检已通过，风险集中在授权、运行库状态与备份三项。**

建议顺序：

1. Owner 批准 ADR-018/019/020 与 `WB-R2A_DELIVERY.md` §2 的映射决策。
2. Owner 授权一次**只读运行库预检**：在 NAS `lifeos` 的 PostgreSQL 容器内执行 `WB-R1-0007_precheck.sql` 与 `WB-R2-0008_precheck.sql`，仅回传汇总计数（脚本不输出正文）；同时确认当前迁移版本与最近一次可恢复备份。
3. 预检全部为 0 异常且备份确认后，再单独授权：隔离空库完整演练 → 正式编号迁移 → `lifeos_worker` 角色 provision → 运行库窗口执行。

## 4. 副作用与环境状态

- 未修改任何 NAS 文件、容器或运行库；未读取任何密钥文件与私人资料正文。
- 本机一次性 PostgreSQL 实例 `pg-p404` 已启动（原为停止状态），仅执行只读预检与回滚预演；如需停止，由 Owner 决定或在后续本地开发时使用。
