# 待审迁移草案（WB-R1）

本目录只存放**尚未审阅、未批准、未执行**的迁移草案，不属于 `packages/database/migrations/`
的正式迁移序列，也不会被 `scripts/test/run-integration.mjs` 自动应用。

| 草案 | 目的 | 状态 |
| --- | --- | --- |
| `WB-R1-0007_precheck.sql` | 只读预检：统计跨空间 `document_version` 行等 | 待审阅，可安全执行预检 |
| `WB-R1-0007_document_workspace_fk.draft.sql` | 以 `(workspace_id, document_id)` 组合外键替换单列文档外键 | 待审阅，未执行 |
| `WB-R1-0007_rollback.sql` | 回滚组合外键，恢复单列外键 | 待审阅，未执行 |
| `WB-R2-0008_precheck.sql` | WB-R2A 只读预检：旧表计数、时间精度/原文分布、时间不变量、文档版本异常、预期映射数量 | 可安全只读执行；本轮未执行 |
| `WB-R2-0008_entity_event_source_revision.draft.sql` | WB-R2A 加性数据内核（entity/event/source/revision/entity_source）草案，字段对齐 handoff/蓝图 | 待审阅，未执行；不计为实现 |
| `WB-R2-0008_rls.draft.sql` | WB-R2A 新内核表 RLS 与 `lifeos_app` 最小权限草案 | 待审阅，未执行 |
| `WB-R2-0008_rollback.sql` | WB-R2A 数据内核草案回滚（仅删新增对象） | 待审阅，未执行 |
| `WB-R2-0009_ops_job_outbox.draft.sql` | WB-R2A Job/Outbox/Worker 心跳草案（含 schemaVersion/aggregateVersion/safe payload 限制） | 待审阅，未执行 |
| `WB-R2-0009_rls.draft.sql` | WB-R2A ops RLS 与 `lifeos_app`/`lifeos_worker` 权限草案（需先创建 `lifeos_worker` 角色） | 待审阅，未执行 |
| `WB-R2-0009_rollback.sql` | WB-R2A Job/Outbox 草案回滚 | 待审阅，未执行 |

## 审阅要点

1. 现有应用写入（`createDocumentWithVersion`）在同一事务内以同一 `workspace_id` 写入
   `core.document` 与 `core.document_version`，无需修改读写 SQL。
2. 草案在事务内先执行聚合检查；存在跨空间行时以 `check_violation` 中止，不修改任何数据。
3. 迁移会对 `core.document`、`core.document_version` 短暂加 `ACCESS EXCLUSIVE` 锁，
   生产环境需安排窗口。
4. 正式实施时必须重新编号（例如 `0007_...sql`）并放入正式迁移目录，经 Owner 确认后执行。
5. 本次 WB-R1/WB-R1.1 仅提交草案，未对演示库或任何现有数据库执行预检、迁移或回滚。
6. WB-R2A 已补 RLS 草案（`0008/0009_rls.draft.sql`）；`lifeos_worker` 角色需在执行前于脚本/部署层 provision（待审）；设计与映射见 `WB-R2A_DATA_MAPPING.md`、`WB-R2_DESIGN_DRAFT.md` 与 `docs/engineering/adr/ADR-018/019/020`。
7. 所有草案均未执行；执行前需只读预检、隔离空库演练、逐项校验与 Owner 批准。
