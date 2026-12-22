# 待审迁移草案（WB-R1）

本目录只存放**尚未审阅、未批准、未执行**的迁移草案，不属于 `packages/database/migrations/`
的正式迁移序列，也不会被 `scripts/test/run-integration.mjs` 自动应用。

| 草案 | 目的 | 状态 |
| --- | --- | --- |
| `WB-R1-0007_precheck.sql` | 只读预检：统计跨空间 `document_version` 行等 | 待审阅，可安全执行预检 |
| `WB-R1-0007_document_workspace_fk.draft.sql` | 以 `(workspace_id, document_id)` 组合外键替换单列文档外键 | 待审阅，未执行 |
| `WB-R1-0007_rollback.sql` | 回滚组合外键，恢复单列外键 | 待审阅，未执行 |

## 审阅要点

1. 现有应用写入（`createDocumentWithVersion`）在同一事务内以同一 `workspace_id` 写入
   `core.document` 与 `core.document_version`，无需修改读写 SQL。
2. 草案在事务内先执行聚合检查；存在跨空间行时以 `check_violation` 中止，不修改任何数据。
3. 迁移会对 `core.document`、`core.document_version` 短暂加 `ACCESS EXCLUSIVE` 锁，
   生产环境需安排窗口。
4. 正式实施时必须重新编号（例如 `0007_...sql`）并放入正式迁移目录，经 Owner 确认后执行。
5. 本次 WB-R1 仅提交草案，未对演示库或任何现有数据库执行预检、迁移或回滚。
