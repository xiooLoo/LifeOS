# ADR-018（草案）：`core.entry` 向 `entity / event / source / revision` 的兼容演进

- **状态：** DRAFT（待 Owner 审阅，未批准、未实施）
- **日期：** 2026-12-22
- **提出：** WB-R1 整改（对应 REVIEW-P4-01 第三节第 8 条）
- **相关：** `docs/blueprint/docs/03-data-model.md`、`packages/database/migrations/0005_core_schema.sql`、`docs/engineering/migrations/README.md`

## 1. 背景

冻结蓝图的数据内核以 `core.entity` 为统一实体目录，配合 `core.event`、`core.person`、`core.place`、`core.relation`、`core.source`、`core.entity_source`、`core.revision`、`memory.entry`、`vault.document` 等表；首版实现为简化模型，仅创建了 `core.entry`、`core.document`、`core.document_version`、`core.audit_log` 四表（`0005_core_schema.sql`），并以 `/entries`、`/documents` 提供内容能力。该简化未经独立 ADR 记录。审查要求：保留现有数据与旧路由，先给出映射、兼容层、回填校验及回滚设计。

## 2. 决策（草案）

采用**分阶段、加性、可回退**的演进，不重写现有表，不在同一迁移中切换读写路径。

### 阶段 0（当前，WB-R1）

- 保持 `core.entry` 为唯一事实来源；不改表结构，不新增 schema。
- 固化字段语义：`entry.time_*` 列对应 `LifeEventTime`（`time_precision`、`occurred_at`、`timezone`、`start_date`、`end_date_exclusive`、`raw_text`）；`status`（`INBOX`/`ARCHIVED`）是工作流状态而非实体类型；`version` 是乐观锁版本，等价于未来 `revision.version_no`。
- 新代码只通过仓储层访问，不直接依赖旧列名，为阶段 1 切读做准备。

### 阶段 1（WB-R2，加性迁移 0008+，待审批）

新增表（不改动既有表）：

| 新表 | 关键列与约束 |
|---|---|
| `core.entity` | `id uuid PK`、`workspace_id`、`entity_type`（`EVENT`/`MEMORY`/`PERSON`/`PLACE`/`DOCUMENT`/…）、`title`、`sensitivity`、`status`、`created_at`、`updated_at`；`UNIQUE (workspace_id, id)` |
| `core.event` | `entity_id`、`workspace_id`，`(workspace_id, entity_id)` 组合外键 → `core.entity`；`category`、时间列与 `core.entry` 同构；`UNIQUE (workspace_id, entity_id)` |
| `core.source` | `id`、`workspace_id`、`source_type`（`MANUAL`/`FILE`/`IMPORT`/`API`/`AI`）、`source_ref`（禁止存放口令或 token） |
| `core.entity_source` | `workspace_id`、`entity_id`、`revision_id`、`source_id`、`locator`；组合外键保证同空间 |
| `core.revision` | `id`、`workspace_id`、`entity_id`、`version_no`、`title`、`body`、`created_at`；`UNIQUE (workspace_id, entity_id, version_no)` |

### 身份与映射规则

1. **标识保持**：回填时 `core.entity.id = core.entry.id`，`core.event.id = core.entry.id`（保留旧 ID 可直接作为新实体 ID，外部链接、审计 `object_id` 与导出引用无需改写）。
2. **类型判定**：`entry.time` 精度非 `UNKNOWN`（或 `YEAR`/`MONTH`/`DAY`/`INSTANT`/`INTERVAL`）的条目生成 `entity_type='EVENT'` 并写 `core.event`；`UNKNOWN` 条目生成 `entity_type='MEMORY'` 且不写 `core.event`。此规则在阶段 1 前由 Owner 确认；如后续需要“事件同时是记忆”，通过 `entity` 与 `memory.entry` 多态关联，不复制实体。
3. **修订映射**：每条 `core.entry` 至少生成 `core.revision` 的 `version_no = entry.version`（当前值）；历史版本不可还原（旧实现未保留正文历史），以 `version_no` 起点继续递增，旧版本号空缺在 API 中明确为不可回溯，不伪造历史。
4. **来源映射**：全部旧条目回填为单条 `core.source(source_type='MANUAL')` 与一条 `core.entity_source`，`locator` 为空；文档来源为 `FILE`。
5. **组合外键**：新表全部以 `(workspace_id, entity_id)` 引用 `core.entity(workspace_id, id)`，与 `core.document_version` 组合外键草案（`WB-R1-0007`）同一原则。

### 兼容层

- 读：`core.entry` 的查询在阶段 1 由兼容视图 `core.entry_compat`（`core.entity` + `core.event` + 最新 `core.revision` 联合）提供同列投影，仓储 SQL 从基表改为视图，API 响应结构不变。
- 写：阶段 1 采用**单事务双写**（旧表 + 新表），或在同一事务内写新表并由触发器/服务层同步旧表；双写期间以旧表为回填校验基准。
- 回填脚本（`scripts/migrate/backfill-entity-model.ts`，待建）：分批 500、事务内校验，支持 `--dry-run` 与断点续跑，全程仅本机一次性库先演练。

### 回填校验（切换前必须通过）

1. 计数：`core.entry` 行数 = `core.entity`（`EVENT`+`MEMORY`）行数；`EVENT` 数 = 精度非 `UNKNOWN` 条目数；`INBOX`+`ARCHIVED` 计数一致。
2. 字段：逐行比对 `id`、`workspace_id`、`title`、`sensitivity`、`status`、`version`、时间六列、`created_at`、`updated_at` 与最新 `revision` 的 `title`/`body`。
3. 约束：不存在跨空间 `(workspace_id, entity_id)`；无重复 `(entity_id, version_no)`；RLS 策略在 `core.entity/event/revision/source/entity_source` 与旧表同等启用。
4. 审计与导出：旧审计 `object_id` 全部可在 `core.entity` 找到；导出清单数量与旧实现逐条一致。
5. 任何不一致即中止并保持旧表为唯一事实来源。

### 阶段 2（切换与退役）

- 读写切换经配置开关完成，观察一个发布周期后，旧 `core.entry` 停止写入并保留为只读归档；删除旧表须单独迁移与 Owner 审批，不在阶段 1 内执行。
- `/entries` 路由在 ADR-019 中通过版本化方式演进为 `/events` 等规范资源，旧路由保留别名至下个大版本。

## 3. 回滚

- 阶段 1 迁移纯加性：回滚只需停止双写/回填脚本，删除新表（回滚 SQL 随迁移提交，先删除新表引用再删除表），旧表未改动，无需数据恢复。
- 阶段 2 切换后回滚：开关切回旧读路径；双写期间旧表仍在更新，不丢数据；禁止在任何阶段先于回滚验证删除旧表。
- 所有迁移草案与回滚脚本置于 `docs/engineering/migrations/` 待审，本轮未执行。

## 4. 未决问题（需 Owner 确认）

1. `UNKNOWN` 时间条目归为 `MEMORY` 是否接受，或全部旧条目统一为 `EVENT` 再细分。
2. 阶段 1 写路径选择“双写”还是“新表 + 触发器同步旧表”。
3. 是否在 WB-R2 同时引入 `memory.entry`，或先仅 `core.entity/event/revision`。
