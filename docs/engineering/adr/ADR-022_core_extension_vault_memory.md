# ADR-022：完整核心扩展模型（人物/地点/关系/标签/记忆/Vault/搜索）

- **Status：** IMPLEMENTED IN CODE（WB-R2B-W2；隔离库测试通过；运行库迁移与 Owner 批准待执行）
- **Date：** 2026-12-25
- **Related：** `docs/blueprint/docs/03-data-model.md`、`packages/database/migrations/0010_core_extension.sql`、`0010_rls.sql`、`packages/database/src/extension-repository.ts`

## Context

W1 落地了 `core.entity/event/source/revision/entity_source` 与 `ops.outbox/job`，但蓝图第 3 章要求的 `core.person/place/relation/tag`、`memory.entry/revision`、`vault.blob/document/document_version/attachment/inbox_item` 与 `search.search_document` 仍缺失。这些是人物与地点、日记与记忆、资料库多版本与统一检索的前置数据模型。

## Decision

1. 加性迁移 `0010_core_extension.sql` 建立 `memory`、`vault`、`search` 三个 schema 及 `core` 扩展表；不修改或删除 `0005` 旧表。
2. 所有业务表带 `workspace_id`；跨实体引用一律使用 `(workspace_id, id)` 组合外键（含 `core.entity` 与 `vault.blob` 的目标唯一键）；`vault.inbox_item` 幂等键使用部分唯一索引。
3. `memory.entry_revision` 与 `vault.document_version`、 `vault.attachment`、`core.entity_tag` 对 `lifeos_app` 只增不改不删；记忆更新通过 `core.entity.version` 乐观锁并追加新版本。
4. `search.search_document` 为派生索引，可由实体与正文重建；敏感等级 1–3 随检索过滤。
5. `0010_rls.sql` 启用全部新表 RLS，遵循 `0006/0008_rls` 的活跃上下文与 OWNER 写入规则；列级 UPDATE 授权，无 DELETE 授权。

## Alternatives

- 把人物、地点、记忆字段塞入 `core.entity.metadata`：违反「统一目录不是万能 JSONB 表」，约束与检索退化，否决。
- 仅沿用旧 `core.document` 单版本模型：无法支持多版本与附件/收件箱，否决。

## Consequences

- 正面：完整覆盖蓝图核心数据契约，为 W3 领域 API 与 W4 档案体验提供基础；跨空间引用由数据库层阻断。
- 成本：新增 13 张表与对应 RLS 策略；旧 API 仍走 `core.entry`/`core.document`，新表的 API 接入在 W3 完成，旧表退役需独立 ADR。
- 限制：单 blob 上限沿用 10 MiB；中文分词与向量检索留待 W3/W5 实测评估。

## Migration

`0010` 已加入 `scripts/docker/init-db.sh` 与隔离集成测试序列；运行库执行前须完成只读预检、备份确认与 Owner 批准。回滚仅删除 `0010` 新增表与 schema，不触碰旧表。

## Security

RLS + `@lifeos/permissions` 双层默认拒绝；不暴露 NAS 绝对路径；敏感等级过滤进入搜索层；无 DELETE 授权、无密钥字段。

## Approval

Owner 尚未批准运行库迁移；状态 IMPLEMENTED IN CODE（隔离库验证通过）。
