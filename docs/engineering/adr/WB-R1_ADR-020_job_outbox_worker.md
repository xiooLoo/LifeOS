# ADR-020（草案）：PostgreSQL Job、Transactional Outbox 与 Worker 执行模型

- **状态：** DRAFT（待 Owner 审阅，未批准、未实施）
- **日期：** 2026-12-22
- **提出：** WB-R1 整改（对应 REVIEW-P4-01 第三节第 9 条）
- **相关：** `docs/blueprint/docs/03-data-model.md`（`ops.job`、`ops.outbox`、`search.index_job`、`ops.export_job`）、`apps/worker/src/main.ts`、`apps/api/src/core/core.service.ts`

## 1. 背景

`apps/worker` 目前仅为进程壳（打印“无任务处理器”），`ops` schema 未建表，`/health/ready` 在 WB-R1 才补充了 API 进程层面的数据库与存储探测，没有任务失败、积压或 worker 心跳视图。业务侧的同步导出、搜索与未来的索引、备份、删除传播、AI 批处理缺少可靠的后台执行模型。蓝图已冻结方向（ADR-008）：PostgreSQL Job + Transactional Outbox，不引入 Redis 等额外服务。

## 2. 决策（草案）

### 2.1 表结构（加性迁移 0009+，待审批）

- `ops.outbox`：`id bigserial PK`、`workspace_id`、`event_type`、`aggregate_type`、`aggregate_id`、`payload jsonb`、`dedupe_key text`、`created_at`、`published_at null`、`UNIQUE (dedupe_key)`。业务写入与 outbox 行在**同一事务**内原子提交；不存密钥与 S2 以上原始正文（仅存引用 ID/locator）。
- `ops.job`：`id uuid PK`、`workspace_id null`、`job_type`、`payload_ref jsonb`、`status`（`PENDING`/`RUNNING`/`SUCCEEDED`/`FAILED`/`DEAD`）、`attempts int default 0`、`max_attempts int default 5`、`next_run_at timestamptz`、`lease_until timestamptz null`、`lease_owner text null`、`idempotency_key text`、`last_error text null`、`created_at`、`updated_at`；`UNIQUE (job_type, idempotency_key)` 防重复入队（`idempotency_key` 为空时不约束）。
- `ops.job` 的消费幂等由 `job_type + idempotency_key` 与各任务自身的结果表唯一约束（如 `search.index_job`、`ops.export_job`）共同保证，重复执行不产生重复副作用。
- RLS：`ops.*` 启用 RLS；`lifeos_app` 仅可插入 outbox（经受控函数或策略）与读取自身空间任务状态；worker 使用独立角色 `lifeos_worker`（新迁移创建，待审批），无超管/BYPASSRLS，按 `workspace_id` 受限并仅拥有领取/更新租约所需列权限。
- 新表同样采用 `(workspace_id, id)` 组合外键与同空间原则（与 ADR-018、`WB-R1-0007` 一致）。

### 2.2 Outbox → Job 流转

1. 领域事务写入业务行 + `ops.outbox`（如 `ENTRY_CREATED`、`DOCUMENT_CREATED`、`ENTRY_DELETED`）；响应不等待下游处理。
2. API 内轻量分发器或 worker 的 dispatcher 以 `SELECT ... FOR UPDATE SKIP LOCKED` 分批拉取未发布 outbox，按 `event_type` 映射把 `ops.job` 入队（`ON CONFLICT DO NOTHING`），并在同事务置 `published_at`。
3. 首批任务类型：
   - `EXPORT_BUILD`：异步导出（ADR-019 阶段 2），产物与 `manifest` 写入存储并由 `ops.export_job` 记录状态；
   - `SEARCH_REINDEX`：重建或增量更新 `search.search_document`；
   - `DELETE_PROPAGATE`（WB-R4）：软删除确认期后的派生物与原件清理，支持“恢复后不复活”（以墓碑版本校验）；
   - 预留 `BACKUP_RUN`（`ops.backup_run`）。

### 2.3 Worker 领取、租约与重试

- 轮询周期默认 2s（可配），每次最多领取 N 条：`UPDATE ops.job SET status='RUNNING', lease_until=now()+interval '5 min', lease_owner=$worker, attempts=attempts+1 WHERE id IN (SELECT id FROM ops.job WHERE status IN ('PENDING','RUNNING') AND next_run_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_run_at FOR UPDATE SKIP LOCKED LIMIT $n) RETURNING *`。
- 租约过期自动可被其他 worker 重新领取；任务处理器必须幂等（以 `idempotency_key` + 结果表唯一键保证）。
- 失败处理：记录 `last_error`（截断且脱敏，不含正文/S2+ 内容）；指数退避 `next_run_at = now() + min(2^attempts * 5s, 1h)`；达到 `max_attempts` 置 `DEAD` 并写审计 `JOB_DEAD`（审计仅记录任务类型与 ID）。
- 优雅停机：收到 SIGTERM 停止领取，等待当前任务完成或租约到期释放；不删除 RUNNING 状态，依赖租约恢复。
- 并发：多 worker 安全；单机 Docker 默认 1 个 worker 实例，不引入额外容器前可先由 API 进程以开关启动内嵌 worker（默认关闭），独立容器在 Compose 中按需增加（部署需另批）。

### 2.4 可观测性与 readiness

- `GET /health/ready` 维持 API 自身 DB/存储探测；新增 `GET /api/v1/health/worker`（或运营端点，需鉴权为 Owner/审计读取）返回：worker 最近心跳、`PENDING/RUNNING/DEAD` 计数、最老待处理任务年龄、最近失败任务摘要（脱敏）。
- Worker 心跳写 `ops.worker_heartbeat`（`worker_id`、`started_at`、`last_seen_at`、`version`）；心跳超时（如 3 倍轮询周期）视为不可用。
- 不把 worker 状态并入 API readiness 的 200/503，避免部署编排误判；由运营视图呈现。

### 2.5 分阶段实施

1. WB-R2a：迁移 `ops.outbox`/`ops.job`/`ops.worker_heartbeat`、仓储、outbox 写入接入 `ENTRY_CREATE`/`DOCUMENT_CREATE`、worker 轮询与幂等测试（模拟崩溃、租约过期、重复领取、退避、DEAD）。
2. WB-R2b：`SEARCH_REINDEX` 与异步导出。
3. WB-R4：`DELETE_PROPAGATE` 与备份任务，配套恢复演练。
4. 每阶段均先在 `lifeos_test_*` 隔离库验证，再经 Owner 批准执行正式迁移。

## 3. 回滚

- 迁移纯加性：`ops` 表与角色可无损删除/停用；worker 默认关闭，可通过配置立即停止消费而不影响 API 读写。
- 已入队任务在回滚前可设为暂停状态；同步导出在过渡期内仍可用，作为异步链路的回退路径。

## 4. 未决问题（需 Owner 确认）

1. worker 作为独立容器运行还是先内嵌 API 进程；对应 Compose/部署变更需另行批准。
2. 任务载荷是否允许保存 S2 引用（仅 ID）与 `payload_ref` 具体字段结构。
3. `lifeos_worker` 角色与 `ops.*` RLS 策略的授权范围（如跨空间系统任务是否允许 `workspace_id IS NULL`）。
