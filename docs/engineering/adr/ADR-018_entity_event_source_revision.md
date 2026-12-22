# ADR-018：统一内容内核与旧表兼容映射（entity/event/source/revision）

- **Status：** PROPOSED（WB-R2A 评审稿；未批准、未实施；取代 WB-R1 阶段同名草案 `WB-R1_ADR-018_entry_to_entity_event_source_revision.md` 作为后续实施依据）
- **Date：** 2026-12-22
- **Related：** `docs/engineering/WB-R2A_DATA_MAPPING.md`、`docs/engineering/migrations/WB-R2-0008_*.sql`、`docs/blueprint/docs/03-data-model.md`

## Context

现有 `0005` 仅建 `core.entry`、`core.document`、`core.document_version`、`core.audit_log`；冻结蓝图要求统一实体目录与事件/来源/版本子模型。旧表已被旧 API、演示数据与现有测试依赖，直接重写/重命名会破坏兼容与可回退性。审查与交接要求：先映射、预检、ADR、OpenAPI、migration 草案，再在独立隔离数据库验证，不得静默丢失数据。

## Decision

1. **加性引入** `core.entity`、`core.event`、`core.source`、`core.revision`、`core.entity_source` 五表，不修改/不删除旧四表；关键关联全部使用 `(workspace_id, id)` 组合外键（含 `0007` 对 `document_version` 的补强）。
2. **身份保持**：旧 `core.entry.id` 直接作为 `entity.id` 与 `event.id`；`core.document.id` 作为 `entity.id`；`revision.version_no` 使用旧 `version`/`document_version.version`。不重发 ID，不伪造历史版本。
3. **类型与时间**：旧 entry 一律映射 `entity_type='EVENT'`，六种 `time_precision`（含 `UNKNOWN`）原样保留在 `core.event`；`raw_text` → `raw_time_text` 逐字节保留；`verification` 默认 `UNCONFIRMED`（不伪造确认）。
4. **权威字段**：`entity` 存标题/摘要/敏感/状态/版本，`event` 存时间与描述，`revision.snapshot_json` 存不可变完整快照（title/body/time/status/sensitivity/archivedAt 等），来源由 `source` + `entity_source` 关联；`source_ref` 不得含口令/token。
5. **映射与异常**：映射规则、异常清单规则（跨空间版本、缺当前版本、异常时间/长度、重复来源等）与回填校验以 `WB-R2A_DATA_MAPPING.md` 为准；异常行原样留在旧表并列清单，不静默丢弃。
6. **兼容优先**：WB-R2 不切换旧 API 读路径；回填/双写在隔离库演练并核对后才讨论切换；旧表永久保留至独立退役 ADR。

## Alternatives

- **直接替换旧表为重命名迁移**：破坏旧 API、测试与回滚，否决。
- **仅用 JSONB 存全部内容**：违反“统一目录不是万能 JSONB 表”，查询/约束/索引退化，否决。
- **单条大迁移同时切换读写**：风险集中、无法分阶段验证，否决。

## Consequences

- 正面：统一对象根与版本/来源可追溯，旧数据零丢失、可校验、可回滚。
- 成本：短期存在旧表与新表并存与同步（回填/双写）复杂度；`0008` 迁移需要 `ACCESS EXCLUSIVE` 锁窗口（新表为空，风险低）；需要应用层保持快照/版本一致性。
- 未决：`verification` 默认值、`core.document` 是否按本设计映射、entity 状态枚举扩展。

## Migration

按 `WB-R2A_DATA_MAPPING.md` §6：只读预检 → 隔离空库应用 0001–0009 → 合成旧数据回填（幂等、分批）→ 全量数量/字段/时间原文/快照/关联校验 → 旧 API 响应对比 → 回滚演练。`0008/0009` 及回滚脚本当前均为 `docs/engineering/migrations/` 草案，未执行；正式实施须重新编号、评审并获 Owner 批准。`0007` 文档组合外键沿用 `WB-R1-0007` 预检+草案。

## Security

- 所有新表启用 RLS，`lifeos_app` 非 owner、非 superuser、无 BYPASSRLS、无 DELETE；仅按空间与活动上下文读写，`revision`/`source`/`entity_source` 仅增不删改（列级授权）。
- 认证/授权仍由 `@lifeos/permissions` 应用层与 RLS 双层执行；导出不因新表旁路授权。
- 不复制真实资料或密钥进入新表 metadata/snapshot；来源引用禁止凭据形态。

## Approval

Owner 尚未批准；状态 PROPOSED。WB-R1.1 独立复核通过后，本条与数据映射/迁移草案一并评审。
