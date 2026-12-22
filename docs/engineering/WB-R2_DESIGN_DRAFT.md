# WB-R2 设计草案：数据内核演进与后台任务

- **状态：** DRAFT（早期设计草案，未批准、未实施、未执行任何迁移；草案不计为功能实现）
- **WB-R2A 细化：** 数据映射/字典见 `WB-R2A_DATA_MAPPING.md`；正式评审稿见 `docs/engineering/adr/ADR-018/019/020`；契约见 `docs/openapi/openapi-v1.1.yaml`；迁移预检与草案见 `docs/engineering/migrations/WB-R2-*`。
- **日期：** 2026-12-22
- **依据：** `LifeOS-Review-5973a25.md` 第 5 节末段；ADR 草案 `WB-R1_ADR-018`、`019`、`020`
- **约束：** 仅使用合成数据；迁移需先只读预检与 Owner 审批；不引入新外部依赖（仅 PostgreSQL）

## 1. 目标与范围

WB-R2 只做两件事，不扩张到人物/地点/关系与 AI：

1. **数据内核演进**：在保留现有 `core.entry`、`core.document`、`core.document_version`、`core.audit_log` 与旧 API 的前提下，加性引入 `core.entity`、`core.event`、`core.source`、`core.entity_source`、`core.revision`，完成映射、双写/回填校验、可回退切换设计。
2. **后台任务基础**：加性引入 `ops.outbox`、`ops.job`、`ops.worker_heartbeat`，实现事务 Outbox、租约领取、退避重试、幂等消费与最小运营视图；Worker 默认关闭，可经配置启用。

非目标（后续轮次）：`memory.entry`、`vault` 重命名、`search` 索引作业落地、人物地点/关系/独立日记、备份恢复任务、删除传播、异步导出替换、AI 网关。

## 2. 数据内核草案（详见 ADR-018 与迁移草案）

### 2.1 表与约束

| 表 | 关键列 | 约束/索引 |
|---|---|---|
| `core.entity` | `id uuid PK`, `workspace_id uuid`, `entity_type core.entity_type`, `title`, `sensitivity smallint`, `status core.entity_status`, `created_at`, `updated_at`, `deleted_at` | `UNIQUE (workspace_id, id)`；`workspace_id` 外键；敏感 1–3；标题非空 ≤120 |
| `core.event` | `id uuid PK`, `workspace_id`, `entity_id`, `category`, 与 `core.entry` 同构的六时间列 | 组合外键 `(workspace_id, entity_id)` → `core.entity`；`UNIQUE (workspace_id, entity_id)`；`UNIQUE (workspace_id, id)` |
| `core.source` | `id uuid PK`, `workspace_id`, `source_type core.source_type`（MANUAL/FILE/IMPORT/API/AI）, `source_ref`, `created_at` | `source_ref` 禁止口令/token（应用层校验+测试） |
| `core.entity_source` | `workspace_id`, `entity_id`, `revision_id`, `source_id`, `locator` | 组合外键分别指向 entity/revision/source 的同空间列；主键/唯一防重复 |
| `core.revision` | `id uuid PK`, `workspace_id`, `entity_id`, `version_no int`, `title`, `body`, `created_at` | `UNIQUE (workspace_id, entity_id, version_no)`；组合外键同空间；body ≤10000 |

全部新表启用 RLS（与 `0006_core_rls.sql` 同模式：`workspace_id = iam.current_workspace_id()` 且活动成员）；`lifeos_app` 最小权限（无 DELETE，审计/版本只增）；新表不修改旧表结构与旧数据。

### 2.2 身份与映射（与 ADR-018 一致）

- 回填 `core.entity.id = core.entry.id`、`core.event.id = core.entry.id`；`core.revision(id 新 UUID, entity_id=entry.id, version_no=entry.version, title, body)`；`core.source(MANUAL)` + `core.entity_source`。
- `time_precision <> 'UNKNOWN' AND start_date/occurred_at 有效` → `entity_type='EVENT'` 且写 `core.event`；`UNKNOWN` → `entity_type='MEMORY'` 且不写 `core.event`（待 Owner 确认，见 ADR-018 未决问题）。
- 历史正文未保留的旧版本号不伪造，从当前 `version` 起继续递增。
- 时间轴排序键沿用 WB-R1.1 的固定展示时区 `Asia/Shanghai`（`occurred_at AT TIME ZONE 'Asia/Shanghai'` / `start_date` / 未知置后），新表索引同步按该表达式建立。

### 2.3 兼容、双写与切换

- 阶段 A：迁移 `0008` 建表与索引（纯加性）+ 只读预检 + 回填脚本 `--dry-run`；旧表仍为唯一来源。
- 阶段 B：应用层单事务双写（旧表 + 新表），开关 `LIFEOS_ENTITY_MODEL=off|shadow|on`；`shadow` 只读校验，`on` 才切换读路径。
- 阶段 C：对照校验通过（计数、逐字段、时间、审计引用、导出条数）后观察一个发布周期，停止旧表单写并保留只读归档；删除旧表须独立迁移与单独审批。

### 2.4 迁移草案文件（未执行）

- `docs/engineering/migrations/WB-R2-0008_entity_event_source_revision.draft.sql`
- `docs/engineering/migrations/WB-R2-0008_rollback.sql`
- `docs/engineering/migrations/WB-R2-0009_ops_job_outbox.draft.sql`
- `docs/engineering/migrations/WB-R2-0009_rollback.sql`

正式实施前必须重新编号进入 `packages/database/migrations/`，先在只读预检与本机一次性库/隔离库验证，再经 Owner 批准执行。

## 3. Job / Outbox / Worker 草案（详见 ADR-020 与迁移草案）

### 3.1 表

- `ops.outbox`：`id bigserial PK`、`workspace_id`、`event_type`、`aggregate_type`、`aggregate_id`、`payload jsonb`、`dedupe_key UNIQUE`、`created_at`、`published_at null`。
- `ops.job`：`id uuid PK`、`workspace_id null`、`job_type`、`payload jsonb`、`status`（PENDING/RUNNING/SUCCEEDED/FAILED/DEAD）、`attempts`、`max_attempts`、`next_run_at`、`lease_until`、`lease_owner`、`idempotency_key`、`last_error`、`created_at`、`updated_at`；`UNIQUE (job_type, idempotency_key)`（非空时）。
- `ops.worker_heartbeat`：`worker_id PK`、`started_at`、`last_seen_at`、`version`。

### 3.2 流转与消费

- 业务事务写业务行 + `ops.outbox`；分发器用 `FOR UPDATE SKIP LOCKED` 将 outbox 映射为 `ops.job` 并置 `published_at`。
- Worker 用 `FOR UPDATE SKIP LOCKED` 领取（租约 5 分钟，过期可重领）；失败指数退避至 `max_attempts` 后 `DEAD` 并写审计 `JOB_DEAD`（仅类型与 ID，不含正文）。
- 幂等：`job_type + idempotency_key` 唯一 + 任务结果表唯一键；SIGTERM 停止领取，等待当前任务或租约到期。
- 运营视图：`GET /api/v1/health/worker`（需审计读取权限）返回心跳、各状态计数、最老待处理年龄、最近失败摘要（脱敏）；不并入 API readiness。

### 3.3 首批任务（后续任务实现，本草案不写实现）

`EXPORT_BUILD`（异步导出，ADR-019 阶段 2）、`SEARCH_REINDEX`、`DELETE_PROPAGATE`、`BACKUP_RUN`（另立 ADR 与迁移）。

## 4. 测试计划（待实施时执行）

- 隔离库集成测试：迁移约束/RLS、组合外键、回填计数与逐字段校验、双写一致性、迁移回滚恢复单列引用；
- 任务测试：Outbox 原子性、`SKIP LOCKED` 多 worker、租约过期重领、退避与 DEAD、重复投递幂等、SIGTERM 行为、心跳超时；
- 兼容性：旧 API 响应字段不变、旧游标/排序在新表路径一致；性能基准在小规模合成数据下记录（不宣称大规模结论）。

## 5. 回滚与风险

- 所有迁移纯加性：回滚脚本删除新表与索引即可；旧表与旧读路径不受影响。
- 风险：双写遗漏或字段偏差（用对照校验与影子读发现，开关可关闭）；`ACCESS EXCLUSIVE` 锁窗口（小表环境可控，生产需安排）；worker 租约与幂等实现缺陷（先以隔离库测试覆盖，不接真实档案）。
- 本草案未执行任何 SQL、未建表、未改代码路径；不得将本草案计为功能完成。
