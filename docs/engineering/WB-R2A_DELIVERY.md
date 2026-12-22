# WB-R2A 交付报告（数据映射、ADR、OpenAPI、迁移预检与草案）

**日期：** 2026-12-22
**阶段：** WB-R2 第一阶段（WB-R2A，设计评审包；**未实施、未迁移、未构建、未部署**）
**依据：** 交接包 `LifeOS_WorkBuddy_Handoff_v1.0`（`03_WB-R2_DATA_KERNEL_WORKER.md`）、“WB-R2 先做数据映射、ADR、OpenAPI、migration 草案，再在独立隔离数据库中实施”
**当前 HEAD：** `dev @ f1b4d50`（工作树干净进入本阶段；本阶段仅新增/修改文档草案，未提交）
**证据级别：** 文档/静态检查；**没有任何数据库执行、代码实现或测试通过声明**

## 1. 本阶段交付物

| 文件 | 内容 | 状态 |
|---|---|---|
| `docs/engineering/WB-R2A_DATA_MAPPING.md` | 旧表 `core.entry/document/document_version/audit_log` → `core.entity/event/source/revision/entity_source` 字段映射、目标数据字典、异常清单规则、回填流程与校验项、兼容/回滚 | 新增 |
| `docs/engineering/adr/ADR-018_entity_event_source_revision.md` | 统一内容内核与旧表兼容映射 ADR（含 Context/Decision/Alternatives/Consequences/Migration/Security/Approval） | 新增 PROPOSED |
| `docs/engineering/adr/ADR-019_openapi_v1_1.md` | OpenAPI 3.1 契约与空间资源路径演进 ADR | 新增 PROPOSED |
| `docs/engineering/adr/ADR-020_job_outbox_worker_v2.md` | Job/Transactional Outbox/Worker 执行模型 ADR（原子领取、租约、续租、退避、死信、幂等、payload 限制） | 新增 PROPOSED |
| `docs/openapi/openapi-v1.1.yaml` | 已实现 API 的 OpenAPI 3.1.0 契约草案（15 路径、20 schema；错误码/分页/幂等/导出/健康） | 新增草案 |
| `docs/engineering/migrations/WB-R2-0008_precheck.sql` | 只读预检：旧表计数、时间精度与 rawText 分布、时间不变量、文档版本缺失/孤儿/跨空间、预期映射数量 | 新增；**未执行** |
| `docs/engineering/migrations/WB-R2-0008_entity_event_source_revision.draft.sql` | 实体内核五表（entity/event/source/revision/entity_source）、枚举、约束、组合外键、触发器、索引 | 重写对齐；**未执行** |
| `docs/engineering/migrations/WB-R2-0008_rls.draft.sql` | 新内核表 RLS 与 `lifeos_app` 最小权限（无 DELETE，revision/source/entity_source 只增） | 新增；**未执行** |
| `docs/engineering/migrations/WB-R2-0009_ops_job_outbox.draft.sql` | `ops.outbox`（eventId/schemaVersion/aggregateVersion 等）、`ops.job`（租约/attempts/幂等键/错误脱敏）、`ops.worker_heartbeat` | 重写对齐；**未执行** |
| `docs/engineering/migrations/WB-R2-0009_rls.draft.sql` | ops RLS 与 `lifeos_app`/`lifeos_worker` 权限（需另行 provision `lifeos_worker` 角色） | 新增；**未执行** |
| `docs/engineering/migrations/WB-R2-0008_rollback.sql`、`WB-R2-0009_rollback.sql` | 仅删除新增表/类型/策略的回滚脚本 | 更新；**未执行** |
| `docs/engineering/migrations/README.md` | 草案清单与状态说明更新 | 修改 |
| `docs/engineering/WB-R2_DESIGN_DRAFT.md` | 头部标注 WB-R2A 细化文档入口（正文保留早期草案） | 修改 |
| `docs/engineering/PROJECT_STATUS.md` | 记录 WB-R2A 交付与未实施状态 | 修改 |

## 2. 关键设计结论（待 Owner/GPT 确认）

1. **旧 entry 统一映射为 EVENT**（含 `UNKNOWN` 时间；`core.event.time_precision='UNKNOWN'`，不伪造 MEMORY 或日期）；`verification` 保守映射 `UNCONFIRMED`。
2. **身份保持**：`entity.id = entry.id` / `document.id`，`revision.version_no = entry.version` / `document_version.version`；不伪造旧历史版本。
3. **快照权威**：`revision.snapshot_json` 保存完整 title/body/time（含 rawText）/status/sensitivity；`event.description` 保留 `body` 副本便于旧检索语义；时间列与 CHECK 规则与旧表一致。
4. **文档映射**：`core.document` → `entity_type='DOCUMENT'`，每个 `document_version` → revision + FILE source；未来 `vault.*` 模型落地后再迁移，旧 `core.document` 保留。
5. **异常不静默**：跨空间版本、缺当前版本、时间不变量违反、rawText 超长、重复 source_ref 等列入异常清单并保留旧行；预检只读可安全执行。
6. **Job/Outbox**：业务写入与 outbox 同事务；job 原子领取租约、幂等键、脱敏错误、DEAD；payload 限 8 KiB 且仅为安全引用元数据；`lifeos_worker` 角色与 RLS 需正式实施前单独 provision/评审。
7. **OpenAPI v1.1**：只记录已实现端点（不伪造未实现的规范空间路径/AI/SSE）；错误码、分页、幂等、导出确认与实现一致；`x-lifeos` 标注差异与计划路径。

## 3. 静态验证（本阶段实际执行）

```text
Ruby YAML 解析 docs/openapi/openapi-v1.1.yaml
  -> ruby yaml ok openapi=3.1.0 paths=15 schemas=20
内部 $ref 解析检查
  -> all refs resolve
人工核对迁移草案与数据字典/ADR/蓝图字段
  -> 字段、约束、索引表达式与映射文档一致（人工审阅，非 SQL 引擎校验）
```

- **未运行**：任何 `psql`/迁移/建库/删库/清表/隔离库演练（本阶段无执行授权窗口）；
- **未运行**：新代码测试（本阶段未编写业务实现代码，仅文档/草案）；
- 上一提交 `f1b4d50` 的回归证据保持不变（单元 12 文件/96、集成 9 文件/75，WorkBuddy 自跑，非独立复验）。
- SQL 草案尚未经 PostgreSQL 解析；可能在 WB-R2B 空库演练时需修正语法/约束细节，这是已知剩余风险。

## 4. 影响分析

- **数据**：无执行；旧表未修改/未重命名/未删除；新表未创建；无数据回填。
- **安全**：RLS/最小权限仅为草案；`lifeos_worker` 角色尚未创建；未授予任何新权限；`source_ref` 禁止凭据形态、payload 大小/脱敏约束已写入草案。
- **性能**：草案为 `core.event` 时间轴新增 `Asia/Shanghai` 表达式索引（与 WB-R1.1 排序键一致）；未建索引未测性能。
- **兼容性**：旧 API/游标/导出行为未改；OpenAPI v1.1 为文档新增；回填/双写未实施，旧路径仍是唯一事实来源。

## 5. 回滚方案

- 本阶段仅文档改动，可按文件还原；无数据库、容器或部署改动。
- 未来执行 `0008/0009` 时：保留卷，先备份；纯加性表回滚用 `WB-R2-0008_rollback.sql` / `WB-R2-0009_rollback.sql`（仅删新增表/类型，不触碰旧表）；禁止 `docker compose down -v`、`--volumes`、`--reset`。
- 文档记录回滚原则见 `WB-R2A_DATA_MAPPING.md` 第 8 节；`WB-R1-0007` 文档组合外键回滚仍见 `WB-R1-0007_rollback.sql`。

## 6. 未完成项 / 下一阶段（WB-R2B，待评审与授权）

- Owner/GPT 评审 ADR-018/019/020 与映射决策（§2 第 1–5 点）；
- 在独立隔离空库执行 0001–0009 演练（含 0007 文档组合外键预检）并修正 SQL 草案语法；
- 实施：`packages/database` 新仓储/回填/双写影子层，旧 API 兼容，Job/Outbox 仓储与 Worker 注册任务/租约/退避/幂等/心跳；
- 测试：空库迁移、合成旧数据回填数量/字段/原文/哈希校验、组合外键/RLS/统一权限、乐观锁、revision 可追溯、Outbox 原子性故障注入、Worker 重复投递/崩溃/租约/重试/幂等、任务失败可查询、旧接口兼容；
- 同步更新 `packages/database/migrations/`（正式编号）与 OpenAPI 一致性测试（如获批准）；
- `lifeos_worker` 角色 provision 脚本/部署变更（需单独批准，不包含在 WB-R2A）。

## 7. 剩余风险与待确认

1. 迁移草案未经 PostgreSQL 执行验证；约束/策略语法与互斥性在空库演练时确认。
2. RLS 草案 `lifeos_worker` 依赖部署层角色 provision；当前仅 `lifeos_migrator`/`lifeos_app`。
3. `core.event.verification` 默认 `UNCONFIRMED`、`core.document` 映射方式待 Owner 确认。
4. OpenAPI 契约尚无自动化一致性测试（WB-R2B 补齐）；规范空间路径仍未实现。
5. 未提交：本阶段文档与草案均在工作树中，按本轮未自动 commit/push；`origin/dev` 仍为 `f1b4d50`。
6. 未开始任何 WB-R2B 代码实现或数据库迁移；等待评审指示。

**停止点：** 完成 WB-R2A 设计交付后停止，等待 Owner/GPT 评审；未执行任何 build、migration、建删库、Docker/重启/部署或自动 commit/push。
