# WB-R2A 数据映射、数据字典与迁移预检设计

**状态：** DRAFT（WB-R2A 设计交付，未批准、未实施、未执行任何迁移）
**日期：** 2026-12-22
**依据：** 交接包 `LifeOS_WorkBuddy_Handoff_v1.0` 的 `01_MASTER_CONTEXT`、`03_WB-R2_DATA_KERNEL_WORKER`；冻结蓝图 `docs/blueprint/docs/03-data-model.md`
**迁移草案：** `docs/engineering/migrations/WB-R2-0008_*`、`WB-R2-0009_*`、`WB-R1-0007_*`
**说明：** 本文为设计与映射规范；对应表结构尚未在演示库或生产库创建，`0008/0009` 仍是草案，不计为实现。

## 1. 范围与原则

- WB-R2 数据内核最小集合：`core.entity`、`core.event`、`core.source`、`core.revision`、`core.entity_source`；旧表 `core.entry`、`core.document`、`core.document_version`、`core.audit_log` **保留不删除、不改名**。
- 所有新表带 `workspace_id`；关键关联使用 `(workspace_id, id)` 组合外键；启动 RLS 并仅授予 `lifeos_app` 最小权限（无 DELETE）。
- 映射不丢失旧数据：无法可靠映射或存在异常的旧行放入**异常清单**并原样保留在旧表，不静默丢弃。
- 回填应先预检（只读）、再在独立隔离数据库演练、逐项校验通过后才允许考虑兼容切换；本轮不执行。
- **决策点（待 Owner 确认）：**
  1. 旧 `core.entry` 全部映射为 `core.entity.entity_type='EVENT'`（含 `UNKNOWN` 时间），`core.event.time_precision='UNKNOWN'` 保留未知；不把未知时间伪造成 MEMORY 或日期。
  2. `core.event.verification` 旧数据无确认标志，保守映射为 `UNCONFIRMED`，不伪造 `OWNER_CONFIRMED`。
  3. `core.document` 映射为 `entity_type='DOCUMENT'`，每个 `document_version` 映射一条 `core.revision` 与一条 `FILE` 来源；未来 `vault.*` 模型（WB-R3/WB-R4）落地后再迁移，`core.document` 元数据保持为当前文件读写来源。

## 2. 旧表字段清点（以 `0005_core_schema.sql` 为准）

| 旧表 | 关键列 | 约束/索引 |
|---|---|---|
| `core.entry` | `id, workspace_id, title, body, time_precision, start_date, end_date_exclusive, occurred_at, timezone, raw_text, status(INBOX/ARCHIVED), archived_at, sensitivity(1..3), version, idempotency_key, created_by, created_at, updated_at, deleted_at` | 幂等唯一索引 `(workspace_id, created_by, idempotency_key) WHERE NOT NULL`；时间一致性 CHECK；`updated_at>=created_at` |
| `core.document` | `id, workspace_id, title, sensitivity, current_version, created_by, created_at, updated_at, deleted_at` | 组合 FK 草案 `WB-R1-0007` 待审 |
| `core.document_version` | `id, workspace_id, document_id, version, filename, mime_type, byte_size, sha256, storage_key, created_by, created_at` | 唯一 `(document_id, version)`；单列 FK 跨空间风险 |
| `core.audit_log` | `id, workspace_id, principal_id, action, resource_type, resource_id, metadata, created_at` | append-only；不纳入 WB-R2 迁移 |

## 3. 目标数据字典（WB-R2 草案，字段与约束）

### 3.1 `core.entity`

| 列 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | uuid | PK | 旧记录沿用旧 ID（entry/document）保持可追溯 |
| `workspace_id` | uuid | NOT NULL, FK→`iam.workspace(id)` RESTRICT | 空间隔离 |
| `entity_type` | enum `core.entity_type` (`EVENT`,`MEMORY`,`PERSON`,`PLACE`,`DOCUMENT`,`PROJECT`,`OTHER`) | NOT NULL | WB-R2 仅映射 EVENT/DOCUMENT |
| `title` | text | NOT NULL，非空 trim 后 1–200 | entry 标题 ≤120 兼容 |
| `summary` | text | NULL，≤1000 | entry 取 `left(btrim(body),200)`；document 取 NULL |
| `sensitivity` | smallint | NOT NULL 1–3（0/1/2/3/4 模型中的可存范围） | 与旧值一致 |
| `status` | enum `core.entity_status` (`ACTIVE`,`ARCHIVED`,`DELETED`) | NOT NULL DEFAULT `ACTIVE` | entry: INBOX→ACTIVE，ARCHIVED→ARCHIVED，deleted→DELETED；document: ACTIVE/DELETED |
| `version` | integer | NOT NULL ≥1 DEFAULT 1 | entry=旧 version；document=current_version |
| `created_by` | uuid | NOT NULL FK→`iam.principal(id)` RESTRICT | 与旧值一致 |
| `created_at` | timestamptz | NOT NULL DEFAULT now() | 旧值 |
| `updated_at` | timestamptz | NOT NULL DEFAULT now()；触发器 `iam.touch_updated_at()` | 旧值/后续更新 |
| `deleted_at` | timestamptz | NULL | 旧值 |
| `metadata` | jsonb | NOT NULL DEFAULT '{}' | 仅非权威扩展：`{legacy:{table,status,archived_at,idempotency_key?}}`（不存正文） |

约束：`UNIQUE (workspace_id, id)` 作为组合外键目标；`updated_at >= created_at`；索引 `(workspace_id, entity_type, updated_at DESC)`。

### 3.2 `core.event`

| 列 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | uuid | PK | 1:1 映射时沿用 entry id |
| `workspace_id` | uuid | NOT NULL | 组合 FK 目标成员之一 |
| `entity_id` | uuid | NOT NULL | `FOREIGN KEY (workspace_id, entity_id) REFERENCES core.entity(workspace_id,id)` RESTRICT |
| `category` | text | NOT NULL DEFAULT `'life'`，1–64 | 旧数据无分类，统一 `life` |
| `time_precision` | `core.time_precision` | NOT NULL DEFAULT `UNKNOWN` | 与旧值一致 |
| `start_date` | date | NULL | 与旧值一致 |
| `end_date_exclusive` | date | NULL | 与旧值一致 |
| `occurred_at` | timestamptz | NULL | 与旧值一致 |
| `timezone` | text | NULL | 与旧值一致 |
| `raw_time_text` | text | NULL，长度 1–500 | 旧 `raw_text` |
| `description` | text | NOT NULL DEFAULT `''`，≤10000 | 旧 `body` 的纯文本副本，保留搜索/展示兼容；权威快照仍在 `core.revision.snapshot_json`（见 §4 一致性规则） |
| `verification` | enum `core.verification` (`UNCONFIRMED`,`OWNER_CONFIRMED`,`DISPUTED`) | NOT NULL DEFAULT `UNCONFIRMED` | 旧数据无该字段，保守默认 |
| `created_at` / `updated_at` | timestamptz | NOT NULL DEFAULT now() | 旧值/后续更新 |

约束：`UNIQUE (workspace_id, entity_id)`（一个实体最多一个 event 扩展）；时间一致性 CHECK 复制 `0005` 规则（`raw_time_text` 替代 `raw_text`）；索引支持时间轴：
`(workspace_id, (CASE WHEN time_precision='INSTANT' THEN occurred_at AT TIME ZONE 'Asia/Shanghai' WHEN start_date IS NOT NULL THEN start_date::timestamp ELSE NULL END) DESC NULLS LAST, updated_at DESC, id DESC)`。

### 3.3 `core.source`

| 列 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | uuid | PK DEFAULT gen_random_uuid() | |
| `workspace_id` | uuid | NOT NULL | |
| `source_type` | enum `core.source_type` (`MANUAL`,`FILE`,`IMPORT`,`API`,`AI`) | NOT NULL | entry→MANUAL；document→FILE |
| `source_ref` | text | NULL，≤512 | 旧 entry：`legacy:entry:<id>`；document：`legacy:document:<id>:v<version>`；CHECK 不含 `password/token/secret/bearer/api_key` 等（保守模式） |
| `captured_at` | timestamptz | NOT NULL DEFAULT now() | 旧 `created_at` |
| `content_hash` | text | NULL，64 位小写十六进制 | 由回填应用计算（无 pgcrypto 依赖）；文件版本可取 `document_version.sha256` |
| `trust_status` | text | NOT NULL DEFAULT `UNVERIFIED`，CHECK IN (`UNVERIFIED`,`REVIEWED`,`TRUSTED`) | 旧手工数据默认 UNVERIFIED |
| `integration_id` | text | NULL ≤128 | 外部集成标识（暂空） |
| `document_id` | uuid | NULL | 文件来源时可关联旧 `core.document.id`（不设跨空间 FK 直到 vault 迁移） |
| `created_at` | timestamptz | NOT NULL DEFAULT now() | |

约束：`UNIQUE (workspace_id, id)`；索引 `(workspace_id, source_type)`。

### 3.4 `core.revision`

| 列 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | uuid | PK DEFAULT gen_random_uuid() | |
| `workspace_id` | uuid | NOT NULL | |
| `entity_id` | uuid | NOT NULL | 组合 FK `(workspace_id, entity_id)` |
| `version_no` | integer | NOT NULL ≥1 | entry: 旧 version；document: document_version.version |
| `snapshot_json` | jsonb | NOT NULL | 不可变版本快照（字段见 §4） |
| `actor_principal_id` | uuid | NOT NULL | 旧 created_by |
| `change_reason` | text | NULL ≤200 | 回填为 `'legacy_backfill'`；后续更新为 `'entry_update'` 等 |
| `created_at` | timestamptz | NOT NULL DEFAULT now() | entry：旧 updated_at；document_version：旧 created_at |

约束：`UNIQUE (workspace_id, entity_id, version_no)`；`UNIQUE (workspace_id, id)`；恢复旧版本必须插入新版本（应用层规范，不在 WB-R2A 执行）。

### 3.5 `core.entity_source`

| 列 | 类型 | 说明 |
|---|---|---|
| `workspace_id` | uuid | NOT NULL |
| `entity_id` | uuid | 组合 FK→`core.entity(workspace_id,id)` |
| `revision_id` | uuid | 组合 FK→`core.revision(workspace_id,id)` |
| `source_id` | uuid | 组合 FK→`core.source(workspace_id,id)` |
| `locator` | text NULL ≤512 | 页码/段落/时间码/字段路径 |
| `created_at` | timestamptz | NOT NULL DEFAULT now() |
| 主键 | `(workspace_id, entity_id, revision_id, source_id)` | 防重复关联 |

### 3.6 Job / Outbox 草案数据字典

详见 `WB-R2-0009_ops_job_outbox.draft.sql`：

- `ops.outbox`：`id bigserial PK, event_id uuid UNIQUE, schema_version int NOT NULL, workspace_id, aggregate_type, aggregate_id, aggregate_version, event_type, payload_safe_json jsonb, occurred_at, published_at, created_at`；事件必须包含 eventId/schemaVersion/workspaceId/aggregateId/aggregateVersion/eventType/occurredAt；`payload_safe_json` 禁止存放正文、密钥、S2+ 原文。
- `ops.job`：`id uuid PK, workspace_id NULL, task_type, status(PENDING/RUNNING/SUCCEEDED/FAILED/DEAD), payload_version, payload_safe_json jsonb, idempotency_key, attempts, max_attempts, next_run_at, lease_until, locked_by, last_error_code, last_error_summary, created_at, updated_at`；`UNIQUE (task_type, idempotency_key)`（非空时）。
- `ops.worker_heartbeat`：`worker_id PK, started_at, last_seen_at, version`。

## 4. 旧表 → 新表映射规则

### 4.1 `core.entry`

目标：`core.entity`（1 行）+ `core.event`（1 行）+ `core.revision`（当前版本 1 行）+ `core.source`（1 行，MANUAL）+ `core.entity_source`（1 行）。

| 目标.列 | 来源/表达式 |
|---|---|
| `entity.id` | `entry.id` |
| `entity.workspace_id` | `entry.workspace_id` |
| `entity.entity_type` | `'EVENT'`（含 UNKNOWN 时间） |
| `entity.title` | `entry.title` |
| `entity.summary` | `left(btrim(entry.body), 200)`（空串则 NULL） |
| `entity.sensitivity` | `entry.sensitivity` |
| `entity.status` | `CASE WHEN deleted_at IS NOT NULL THEN 'DELETED' WHEN status='ARCHIVED' THEN 'ARCHIVED' ELSE 'ACTIVE' END` |
| `entity.version` | `entry.version` |
| `entity.created_by` | `entry.created_by` |
| `entity.created_at/updated_at/deleted_at` | 同名列 |
| `entity.metadata` | `jsonb_build_object('legacy', jsonb_build_object('table','core.entry','status',entry.status,'archived_at',entry.archived_at,'idempotency_key_present',entry.idempotency_key IS NOT NULL))` |
| `event.id` | `entry.id` |
| `event.workspace_id/entity_id` | `entry.workspace_id` / `entry.id` |
| `event.category` | `'life'` |
| `event.time_precision` | `entry.time_precision` |
| `event.start_date` | `entry.start_date` |
| `event.end_date_exclusive` | `entry.end_date_exclusive` |
| `event.occurred_at` | `entry.occurred_at` |
| `event.timezone` | `entry.timezone` |
| `event.raw_time_text` | `entry.raw_text`（原文；`约在2018年`/`学生时代` 原样保留） |
| `event.description` | `entry.body` |
| `event.verification` | `'UNCONFIRMED'` |
| `event.created_at/updated_at` | 同名列 |
| `revision.id` | 新 uuid（应用层生成或 `gen_random_uuid()`） |
| `revision.workspace_id/entity_id` | `entry.workspace_id` / `entry.id` |
| `revision.version_no` | `entry.version`（当前快照；历史版本旧库未保留，不伪造） |
| `revision.snapshot_json` | `{schemaVersion:1, title, body, time:{precision,startDate,endDateExclusive,occurredAt,timezone,rawText}, status, sensitivity, archivedAt, createdAt, updatedAt, idempotencyKeyPresent}`（时间用 ISO/字符串，完整保留 rawText） |
| `revision.actor_principal_id` | `entry.created_by` |
| `revision.change_reason` | `'legacy_backfill'` |
| `revision.created_at` | `entry.updated_at` |
| `source.id` | 新 uuid |
| `source.workspace_id` | `entry.workspace_id` |
| `source.source_type` | `'MANUAL'` |
| `source.source_ref` | `'legacy:entry:' || entry.id`（内容确定性，支持幂等重跑） |
| `source.captured_at` | `entry.created_at` |
| `source.content_hash` | 回填应用计算：`sha256(canonical({title,body,time,status,sensitivity,archived_at,created_at,updated_at}))`；失败则 NULL 并记录异常（不阻塞） |
| `source.trust_status` | `'UNVERIFIED'` |
| `entity_source` | `(workspace_id, entity_id, revision_id, source_id, locator='legacy.entry')` |

**幂等键**：`entry.id` 作为 entity/event id；`revision` 唯一键 `(workspace_id, entity_id, version_no)`；`source` 唯一定位 `(workspace_id, source_ref)`（草案增加 UNIQUE `(workspace_id, source_ref) WHERE source_ref IS NOT NULL` 以支持重跑幂等）；`entity_source` 主键去重。重复回填使用 `ON CONFLICT DO NOTHING`，若已存在行内容不一致则写入异常清单（`entity_backfill_exception` 仅作为回填脚本输出，不新增表）。

### 4.2 `core.document` / `core.document_version`

| 目标 | 映射 |
|---|---|
| `entity`（每文档 1 行） | `id=document.id`，`entity_type='DOCUMENT'`，`title`，`summary=NULL`，`sensitivity`，`status = deleted_at? 'DELETED':'ACTIVE'`，`version=current_version`，`created_by`，时间列，`metadata.legacy.table='core.document'` |
| `revision`（每个 document_version 1 行） | `entity_id=document_id`，`version_no=version`，`snapshot_json={schemaVersion:1, title:document.title, filename, mimeType, byteSize, sha256, storageKey, currentVersion:document.current_version, createdAt}`，`actor_principal_id=version.created_by`，`change_reason='legacy_backfill'`，`created_at=version.created_at` |
| `source`（每个版本 1 行） | `source_type='FILE'`，`source_ref='legacy:document:'||document_id||':v'||version`，`captured_at=version.created_at`，`content_hash=version.sha256`，`trust_status='UNVERIFIED'`，`document_id=document_id` |
| `entity_source` | 每个版本关联其 revision 与 source，`locator=version.filename` |

文档的 `core.document.current_version` 与版本行缺失、跨空间版本等问题由预检列出异常，原样保留不迁移。

### 4.3 `core.audit_log`

保持不变，不映射到新表；WB-R2 不新增审计表。后续审计扩展（成功/拒绝/失败、结果码）单独 ADR。

## 5. 异常清单规则

预检与回填必须输出并保留以下异常类别（行计数 + 样本 ID，禁止输出正文/敏感内容到普通日志）：

| 类别 | 条件 | 处理 |
|---|---|---|
| `CROSS_WORKSPACE_DOC_VERSION` | `document_version.workspace_id <> document.workspace_id` 或无对应 document | 中止文档回填该行，列入异常清单；旧表不改 |
| `MISSING_CURRENT_VERSION` | `document.current_version` 无对应 version 行 | 不建文档 entity 或建 entity 但注明异常；不静默补版本 |
| `UNSUPPORTED_TIME_PRECISION` | precision 与时间列不一致（现有 CHECK 应已阻止） | 中止该行回填并列异常 |
| `RAW_TEXT_TOO_LONG` | `raw_text` >500 或空串 | 中止该行回填并列异常 |
| `DUPLICATE_SOURCE_REF` | 同一 `source_ref` 指向不同内容哈希 | 保留首条，其余列异常，不覆盖 |
| `DELETED_WITH_ACTIVE_FLAG` | 状态/软删除标志矛盾 | 列异常，按 `deleted_at` 设 DELETED 并记录 |

预检 SQL：`docs/engineering/migrations/WB-R2-0008_precheck.sql`（只读，可在任何副本/隔离演练库安全执行；不会修改数据）。

## 6. 回填流程与验证

### 6.1 流程（后续实施阶段执行，本轮不执行）

1. 只读预检：输出 §5 计数与样本、旧表计数、时间精度分布、文档版本覆盖、跨空间问题。
2. 在独立隔离空库应用 0001–0009（含 0007 文档组合外键、0008/0009 新内核与 ops）。
3. 写入合成旧数据（与预检样本结构一致），运行回填脚本（幂等、分批 500 行、单事务/批事务可重入）。
4. 执行 §6.2 全量核对 SQL/脚本；任一不一致则保持旧表为唯一读写源并回滚新表（0008/0009 rollback 草案）。
5. 兼容层影子读：旧 API 响应与新表读取投影逐条一致后才允许切换写路径（后续实施阶段）。

### 6.2 校验项（必须全部相等/通过）

- 数量：`core.entry` 总行数 = `core.entity` where metadata.legacy.table='core.entry'；entry 非删除/归档/INBOX 计数分别对应 entity 状态；`core.event` 计数等于 entry 数（含 UNKNOWN）。
- 字段：逐条核对 `entity.id/title/sensitivity/status/version/created_at/updated_at`、`event.time_precision/start_date/end_date_exclusive/occurred_at/timezone/raw_time_text/description` 与旧行相等（`raw_text` 逐字节相等）。
- 修订：每个 entry 当前 version 有且仅有一条 revision 且 `snapshot_json->>'title'`/`->>'body'` 与旧行相等；document 的 version 行数 = revision 数。
- 来源关联：每个 revision 至少一条 entity_source 且同 workspace；source_ref 计数与旧行/版本数一致。
- 空间：新表不存在 `workspace_id` 不一致的组合引用（组合 FK + SQL 检查）。
- 哈希：对回填 snapshot 重新计算 content_hash 与存储值一致（应用脚本）。
- 导出/API：旧接口导出 entries/documents 数量与旧基线一致（旧代码未切读路径前只验证新表映射）。
- 回滚演练：在隔离库执行 0008/0009 rollback 草案后旧表数据完整、无遗留新表引用（或回滚失败时能从备份恢复）。

## 7. 兼容性与切换策略

- 旧 API `/api/v1/entries`、`/documents`、`/search`、`/export` 在 WB-R2 保持读取 `core.entry`/`core.document`；新内核先以回填 + 双写（或触发器）影子阶段验证，不切换读路径。
- 旧字段到新模型读投影（未来）：`entity.title`、`event.*`、最新 `revision.snapshot_json.body`、`entity.status='ARCHIVED'` 对应时间轴、`metadata.legacy` 保真。
- 旧时间轴游标格式与固定 `Asia/Shanghai` 排序规则继续使用；新 `core.event` 索引使用同一表达式。
- 删除：WB-R2 不改变软删除语义；`deleted_at` 映射 `entity.status='DELETED'`，旧 API 过滤逻辑保持。

## 8. 回滚原则

- 0008/0009 均为纯加性新表/枚举，未修改旧表；回滚草案只删除新增表/类型/策略/授权（先删依赖表再删类型）。0007 文档组合外键保留卷式回滚脚本见 `WB-R1-0007_rollback.sql`。
- 回滚前先确认无业务已切换到新表（WB-R2 尚未切换）；如未来已双写，则先关闭开关、核对旧表完整后再执行回滚。
- 禁止删除旧表或清空旧数据；禁止触碰演示/生产库（除获批准的正式执行窗口）。

## 9. 待 Owner 决策（不阻塞 WB-R2A 文档评审）

1. `core.event.verification` 默认 `UNCONFIRMED` 是否接受（或手工旧数据视为 `OWNER_CONFIRMED`）。
2. `core.document` 是否在 WB-R2B 同步映射为 `DOCUMENT` entity（本设计按“是”设计，但保留旧 vault 模型替代路径）。
3. 新 `core.entity.status` 枚举值（ACTIVE/ARCHIVED/DELETED）是否满足未来生命周期，或需增加 `MERGED` 等（WB-R3 再扩）。
4. 0007 文档同空间组合外键与 0008/0009 是否作为同一迁移批次评审/执行；建议 0007 先独立执行（风险低、预检已有）或与 0008 同窗口。
