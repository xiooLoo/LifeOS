# ADR-020：PostgreSQL Job、Transactional Outbox 与 Worker 执行模型

- **Status：** PROPOSED（WB-R2A 评审稿；未批准、未实施；取代 `WB-R1_ADR-020_job_outbox_worker.md` 作为实施依据）
- **Date：** 2026-12-22
- **Related：** `docs/engineering/WB-R2A_DATA_MAPPING.md` §3.6、`docs/engineering/migrations/WB-R2-0009_*.sql`、`apps/worker/src/main.ts`

## Context

`apps/worker` 当前仅为骨架（无注册任务），无 Outbox/Job 表，无法保证业务写入与异步任务原子性；冻结决定（ADR-008）使用 PostgreSQL 持久任务队列 + Transactional Outbox，不引入 Redis/BullMQ；交接要求任务可原子领取、租约、续租、崩溃恢复、重试退避、死信可见、at-least-once 下幂等消费，且 payload 不能成为任意 Shell/路径操作。

## Decision

1. **表结构**（`ops` schema）：
   - `ops.outbox`：`id bigserial PK, event_id uuid UNIQUE, schema_version int, workspace_id, aggregate_type, aggregate_id, aggregate_version, event_type, payload_safe_json jsonb, occurred_at, published_at NULL, created_at`；唯一 `dedupe_key` 支持幂等事件；业务写入与 outbox 插入**同一事务**。
   - `ops.job`：`id uuid PK, workspace_id NULL, task_type text, status enum(PENDING,RUNNING,SUCCEEDED,FAILED,DEAD), payload_version int, payload_safe_json jsonb, idempotency_key text, attempts int, max_attempts int, next_run_at, lease_until NULL, locked_by NULL, last_error_code NULL, last_error_summary NULL, created_at, updated_at`；`UNIQUE (task_type, idempotency_key) WHERE idempotency_key IS NOT NULL`。
   - `ops.worker_heartbeat`：`worker_id PK, started_at, last_seen_at, version`。
2. **事件契约**：必须包含 `eventId`、`schemaVersion`、`workspaceId`、`aggregateId`、`aggregateVersion`、`eventType`、`occurredAt`；`payload_safe_json` 只存最小元数据/引用，不含 S2+ 正文、密钥、口令、原始附件。
3. **流转**：业务事务写业务行+outbox；dispatcher 以 `FOR UPDATE SKIP LOCKED` 将未发布 outbox 映射为 job（按 eventType/taskType 白名单，`ON CONFLICT DO NOTHING`）并置 `published_at`；Worker 只执行代码显式注册的 task handler。
4. **领取与恢复**：`UPDATE ... WHERE (status IN ('PENDING','RUNNING') AND (lease_until IS NULL OR lease_until < now())) ORDER BY next_run_at FOR UPDATE SKIP LOCKED LIMIT n` 置 RUNNING、`lease_until=now()+5min`、`locked_by=worker_id`、`attempts=attempts+1`；处理中续租；进程崩溃后租约到期可重领。
5. **幂等与重试**：at-least-once；handler 必须按 `task_type + idempotency_key`/业务唯一键幂等；失败记录 `last_error_code` 与脱敏摘要（≤500 字符，无正文）；指数退避 `next_run_at=now()+min(2^attempts*5s,1h)`；达到 `max_attempts` 置 `DEAD` 并写审计 `JOB_DEAD`（仅类型/ID）。
6. **Worker 约束**：SIGTERM 停止领取并尽量完成当前任务；无任意 Shell/路径/网络工具；task payload 经 schema 校验（白名单字段），未知 task_type 拒绝入队/不执行；WB-R2 只实现合成验证任务（如 `SYNTHETIC_ECHO`/`SYNTHETIC_AUDIT`），不实现真实备份、删除传播或 AI 任务。
7. **可观测性**：`GET /api/v1/health/worker`（后续实现，需审计读取授权）返回心跳、各状态计数、最老待处理年龄、最近失败（脱敏）；不并入 API readiness 的 200/503。
8. **权限**：`ops.*` 启用 RLS；`lifeos_app` 只获最小 INSERT/SELECT/SELECT FOR UPDATE/列级 UPDATE；Worker 默认复用 `lifeos_app` 角色并以事务内系统任务上下文运行（或后续经单独迁移/审批创建最小权限 `lifeos_worker` 角色——须 Owner 另行批准，不包含在本草案执行中）。

## Alternatives

- **Redis/BullMQ**：违反冻结决定，否决。
- **应用内存队列/定时扫描业务表**：崩溃丢失、无法保证原子性，否决。
- **在 API 进程内直接执行所有异步逻辑**：耦合、不可恢复，否决（仅允许开关式内嵌 dispatcher 作为开发便利，默认关闭）。

## Consequences

- 正面：不新增基础设施；业务与事件原子；任务可恢复、可观测、可重试；幂等约束显式化。
- 成本：需要 dispatcher/worker 轮询与监控；数据库存在任务表写入与锁竞争（小规模个人使用可控）；`ops` 维护需清理策略（后续 ADR）。
- 安全：避免 payload 充当任意命令；来源/任务表访问受限。

## Migration

加性迁移 0009（+RLS 草案）待评审；先在隔离库验证，不触碰演示/生产库。首批合成任务与测试（原子性、重复投递、租约过期、退避、DEAD、取消/超时、SIGINT/SIGTERM）在 WB-R2B 实施，当前未编写实现代码。

## Implementation note (WB-R2B, 2026-12-24)

正式迁移 `0009_rls.sql` 采用 `lifeos_worker` 为 `NOLOGIN` 角色并 `GRANT lifeos_worker TO lifeos_app`（由 `init-db.sh` 与 `run-integration.mjs` provision），Worker 复用 `lifeos_app` 连接即满足 `TO lifeos_worker` 策略，无需新增数据库口令或密钥；该角色仅具 `ops` schema 权限，不访问 `core.*` 业务表。对应代码与隔离库测试已完成，运行库迁移与部署未执行。

## Approval

Owner 尚未批准；状态 PROPOSED（代码已在隔离库验证，运行库执行待批准）。
