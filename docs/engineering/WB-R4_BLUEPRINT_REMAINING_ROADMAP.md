# WB-R4 · 按冻结蓝图开发剩余功能与模块路线图

- **状态：** DRAFT（工作计划；未批准、未实施、未迁移、未部署）
- **日期：** 2026-12-24
- **依据：** `docs/blueprint/docs/01-product-spec.md`、`02-architecture.md`、`03-data-model.md`、`04-api-contract.md`、`05-security-privacy.md`、`06-backup-portability.md`、`07-ui-design.md`、`10-implementation-plan.md`、`11-adr-register.md`；工程现状 `docs/engineering/PROJECT_STATUS.md`、`WB-R2A_DELIVERY.md`、`ADR-018/019/020`；当前 `dev @ 97176f7`
- **并行状态：** NAS 同步设计（ADR-021 / `WB-R3_NAS_READONLY_INDEX_DESIGN.md`）按 Owner 决定**暂缓实施**

## 1. Owner 最新决策（2026-12-24）

1. LifeOS 已运行于极空间 NAS 的 Docker Compose 项目 `lifeos`（Owner 陈述；本轮**未连接或核实**该 Compose 项目的配置、卷与运行状态，且与 `PROJECT_STATUS.md` 中「`nas-prod` 未部署」的记载存在需要对齐之处）。
2. **暂停 NAS 资料同步**，优先按最初冻结蓝图补齐 LifeOS 未实现的模块与功能，包括 ADR-018/019/020 的实施与十二大领域数据模型。
3. 本轮仅产出开发计划；未授权代码实施、数据库迁移、构建、Docker 操作或 NAS 连接。

## 2. 蓝图 vs 现状差距矩阵

证据基线：`packages/database/migrations/0001..0006`、`apps/api/src/app.module.ts`（仅 Health/Auth/Core 三个模块）、`apps/web/src/views/`。

| 蓝图模块 | 冻结要求 | 当前实现 | 缺口 |
|---|---|---|---|
| IAM / 工作空间 | `iam` 6 表、默认拒绝、对象级授权 | 已实现（0001–0004、`@lifeos/permissions`） | 会话轮换、口令重置/MFA、家庭/受信任成员启用 |
| 统一内容内核 | `core.entity/event/person/place/relation/source/revision/tag` | 仅 `core.entry/document/document_version/audit_log`（0005–0006） | **ADR-018 五表草案未实施**；`person`、`place`、`relation`、`tag`、`memory.entry` 无表 |
| Vault 文件 | `vault.blob/document/document_version/attachment/inbox_item`、多版本、下载再授权 | `core.document_version` 单版本，≤10 MiB，5 MiB 上传上限 | 多版本追加、删除/改名、流式下载、大文件策略、统一 `vault.*` |
| Ops / Worker | ADR-008 PostgreSQL Job + Transactional Outbox；独立最小权限 Worker | `apps/worker` 空壳，无表无任务 | **ADR-020 未实施**；`ops.outbox/job/worker_heartbeat`、`lifeos_worker` 角色、调度与恢复 |
| API 契约 | ADR-006 REST/JSON + SSE + OpenAPI 3.1；规范空间路径 | 13 个扁平端点 + `x-lifeos-workspace-id`；`openapi-v1.1.yaml` 草案 | **ADR-019 未实施**；`/workspaces/{workspaceId}/...`、SSE、契约一致性测试 |
| 记忆与笔记 | `memory.entry/revision`、Markdown 版本历史 | 无 | 全部缺失 |
| 搜索 | `search.search_document`、中文分词实测、V0.2 评估 pgvector | 标题/正文/文件名子串匹配 | 索引表、中文分词实测、增量索引任务、结果来源定位 |
| 删除与导出 | 软删除立即停检、彻底删除传播、JSONL/Markdown/CSV/原件 + 校验清单 | 同步 JSON 导出 + 文本、软删除 | 删除传播任务、异步归档包、tombstone 与备份重放 |
| 备份恢复 | 加密离线/异地备份、空白实例恢复演练、RPO/RTO | 无 | 全部缺失 |
| AI 助手 | ModelGateway、只读问答、引用、逐次外传授权 | 接口存在，无供应商实现，Web 标注「AI 已关闭」 | 全部缺失 |
| 十二大领域 | 长期产品地图，后续以独立业务表扩展 | 无专业表；仅收件箱/时间轴/资料库基础能力 | `planning/career/finance/health/family/creator/legacy` 等 schema 未建 |
| UI 与 PWA | 冻结菜单、响应式、PWA shell、离线录入队列 | 首页/收件箱/时间轴/搜索/资料库/我的 + 卷四·见微入口（古风水墨 UI） | 人生档案、日记与记忆、人物与地点、导出与备份、安全与权限、系统设置、PWA |
| 测试与验收 | AT-001..015、1 万实体/5 万关系性能基准、E2E | 单元 12 文件/96、集成 9 文件/75（历史结果，未独立复验）；无 E2E | 新内核/Worker/备份恢复/性能/E2E 测试全缺 |

## 3. 十二大领域落地策略

蓝图 §3 明确：`planning`、`career`、`finance`、`health`、`family`、`creator`、`legacy` 等专业表在后续版本扩展，**V0.1 不提前建空页面**。建议按「基础内核 → 高频领域 → 敏感领域」推进，每个领域独立 schema、独立迁移与权限策略，不把专业字段塞进 `core.entity.metadata`：

| 批次 | 领域 | 建议 schema / 表方向 | 说明 |
|---|---|---|---|
| 基础（先做） | 人生档案、时间轴 | `core.entity/event/source/revision`、`core.person/place/relation`、`memory.entry` | 其余十个领域均依赖此层 |
| 第 1 批 | 目标与决策、创造 | `planning.*`、`creator.*` | 与收件箱、见微/LifeOS 产出目录衔接，敏感等级较低 |
| 第 2 批 | 认知、数字资产、世界观察 | `cognition.*`、`digital_asset.*`、`world.*` | 依赖搜索与来源引用能力 |
| 第 3 批 | 事业、家庭、健康、财富、生命传承 | `career.*`、`family.*`、`health.*`、`finance.*`、`legacy.*` | 涉及 S3/S4 敏感数据、同意状态与删除权，须单独设计授权与备份策略 |

> 财富、健康、家庭、生命传承领域在采集与索引前必须完成敏感等级、同意状态与删除传播的专项评审；不得先入库后补权限。

## 4. 分波实施路线图

每波均以「Definition of Ready / Done」（蓝图 §4、§5）为准；**波次顺序是依赖关系，不是排期承诺**。每波结束形成可验证的独立交付，不自动进入下一波或部署。

### W1 · 内核与任务基座（对应 ADR-018/019/020）

- **当前状态（2026-12-24）：仓库内实现与隔离库验证已完成；运行库迁移、构建与部署未执行。**
  - 正式迁移：`0007_document_workspace_fk.sql`、`0008_entity_event_source_revision.sql`、`0008_rls.sql`、`0009_ops_job_outbox.sql`、`0009_rls.sql`；`scripts/docker/init-db.sh` 与 `scripts/test/run-integration.mjs` 已加入迁移与 `lifeos_worker`（NOLOGIN，授予 `lifeos_app`）provision。
  - 仓储与 Worker：`packages/database/src/kernel-repository.ts`（幂等回填 + 实体查询）、`ops-repository.ts`（outbox 同事务入队、白名单派发、租约领取/续租、退避/DEAD、心跳、健康统计）、`pool.ts`；`apps/worker/src/main.ts`（仅注册合成任务，无任意 Shell/路径/网络）。
  - 验证：`devbridge.sh check`（11 工作空间 typecheck）通过；`pnpm lint` 通过；单元测试 13 文件 / 102 通过；隔离库集成测试 10 文件 / 79 通过（含新增 K01–K04）。
  - 未执行：ADR-018/019/020 的 Owner 批准、运行库只读预检与备份确认、正式迁移写入 `lifeos` 运行库、OpenAPI 规范路径与契约测试（列入 W3）。
- **前置授权（运行库写入阶段）**：Owner 批准 ADR-018/019/020 与映射决策；授权隔离空库演练（**不触碰 NAS `lifeos` 运行库**）。
- **交付**：
  1. 正式编号迁移 `0007`（`document_version` 同空间组合外键）、`0008`（`core.entity/event/source/revision/entity_source` + RLS）、`0009`（`ops.outbox/job/worker_heartbeat` + RLS）；先预检、后空库演练、修正 SQL 草案语法。
  2. `packages/database` 新仓储、旧数据回填/双写影子层；旧 `core.entry`/`core.document` 读路径保持兼容。
  3. `apps/worker` 注册 dispatcher + 合成任务（租约、续租、退避、DEAD、幂等、心跳）；`lifeos_worker` 最小权限角色 provision 脚本（单独批准）。
  4. 规范空间路径 `/api/v1/workspaces/{workspaceId}/...` 与旧扁平路径并存；OpenAPI v1.1 一致性测试。
- **验收**：空库迁移成功、合成旧数据回填数量/字段/时间原文/哈希一致、Outbox 原子性与故障注入、Worker 重复投递/崩溃恢复、旧 API 回归；AB/AT-003、AT-005、AT-006 通过。

### W2 · 完整核心数据模型

- **当前状态（2026-12-25）：仓库内实现与隔离库验证已完成；运行库迁移与部署未执行。**
  - 迁移：`0010_core_extension.sql`、`0010_rls.sql`（13 张表、3 个新 schema、组合外键、列级 UPDATE、无 DELETE）；`init-db.sh` 已加入幂等检查。
  - 仓储：`packages/database/src/extension-repository.ts`（人物/地点/关系/标签/记忆与版本/Vault blob 与文档多版本/收件箱幂等/搜索索引）。
  - 验证：`devbridge.sh check` 通过；`devbridge.sh test` 单元 13 文件 / 102 通过；`run-integration.sh` 隔离库 11 文件 / 83 通过（新增 E01–E04）；`pnpm lint` 通过。
  - ADR：`ADR-022_core_extension_vault_memory.md`（IMPLEMENTED IN CODE，运行库迁移待批准）。
- **验收**：跨空间外键拒绝、RLS 与 `@lifeos/permissions` 双层校验、敏感等级抑制检索、文件 SHA-256 与原子提交、关系两端同空间（隔离库已通过；运行库待执行）。

### W3 · 领域 API 与规范契约（部分完成：2026-12-25）

- **交付**：实体/事件/人物/地点/关系/来源/版本/记忆/文件多版本/收件箱/时间轴/搜索 API；按 ADR-019 对齐 OpenAPI 3.1；SSE 事件推送（只读状态通知，不含私人正文）；错误码与幂等/乐观锁统一。
- **验收**：契约一致性自动化测试、并发冲突 409/412、幂等重放、下载与搜索逐次再授权、AT-001/002/003/005/006。
- **已落地（2026-12-25）**：`0011_audit_domain_actions.sql` 扩展审计动作白名单；`extension-repository.ts` 新增 8 个只读查询；`CoreService/CoreController` 新增 `GET entities`、`GET/POST people`、`GET/POST places`、`GET/POST relations`、`GET/POST tags`、`POST tags/:tagId/entities/:entityId`、`GET/POST memories`、`PATCH memories/:entityId`（乐观锁 409）、`GET vault/documents`、`GET/POST inbox-items`（幂等重放、CSRF 保护）；新增 `extension-validation.ts` 与 API 级集成测试 `wb-r2b-domain-api.test.ts`（D01–D03）。
- **尚未完成**：SSE 状态通知、OpenAPI 3.1 新路径与契约一致性自动化测试、Vault 上传/多版本写入 API、事件/来源/版本只读 API、AT 级验收用例；领域记录当前映射 `WORKSPACE` 集合资源（`@lifeos/permissions` 尚无 PERSON/PLACE 等类型，默认拒绝语义保留）。

### W4 · 档案体验与 UI 补齐

- **交付**：按 `07-ui-design.md` 补齐人生档案、日记与记忆（Markdown 版本历史/对比/恢复）、人物与地点关联、资料库多版本、统一收件箱审核流、时间轴过滤与年份导航、增强搜索；响应式与 PWA shell（Service Worker 只缓存静态资源，不缓存私人 API 响应）。
- **验收**：无 AI 时核心录入/浏览/检索完整；未知时间显示「时间待确认」；离线录入队列加密且需用户确认同步；AT-001、AT-013（后续基准）。

### W5 · 可靠性：删除、导出与备份恢复

- **需新增 ADR**：`ADR-023` 删除传播、备份加密格式与恢复演练。
- **交付**：软删除立即退出检索/AI/附件；彻底删除任务按版本/索引/引用/blob/备份保留期清理并写最小 tombstone；异步导出归档包（JSONL/Markdown/CSV/原件/SHA-256 清单）；加密备份与**空白实例恢复演练**，实测 RPO/RTO。
- **验收**：AT-010、AT-011、AT-014；禁止 `docker compose down -v` / `--volumes` / `--reset` 作为回滚手段。

### W6 · 只读 AI 与模型网关

- **需新增 ADR**：`ADR-024` 模型网关供应商策略、引用与 S2/S3 逐次外传审批。
- **交付**：ModelGateway 供应商实现、只读问答、引用绑定 `revision_id` + locator、点击引用重新授权、资料不足明确拒答；断外网时核心功能不受影响。
- **验收**：AT-007、AT-008、AT-009、AT-015；日志不含完整 prompt 与私人正文。

### W7 · 十二大领域扩展表与模块

- 按 §3 批次逐一立项（每域独立 ADR、迁移、权限矩阵、UI 菜单与验收用例）；**先完成基础内核（W1–W4）再启动**。
- 每个域进入开发前需确认：字段清单、敏感等级、与其他实体的关系类型、导出映射与删除传播范围。

### W8 · 验收与交付候选

- 执行 AT-001..015、1 万实体/5 万关系性能基准、Playwright E2E、安全审计与故障演练；形成 Gate D 交付报告并由 Owner 决定是否提交与发布。

## 5. 待新增/待批准 ADR 清单

| ADR | 主题 | 当前状态 | 建议决策时点 |
|---|---|---|---|
| ADR-018 | 统一内容内核与旧表兼容映射 | PROPOSED | **W1 前** |
| ADR-019 | OpenAPI 3.1 契约与空间资源路径 | PROPOSED | **W1 前** |
| ADR-020 | Job / Transactional Outbox / Worker | PROPOSED | **W1 前** |
| ADR-021 | NAS 只读索引连接器 | PROPOSED（暂缓） | W7 之后重启评估 |
| ADR-022 | 完整核心模型与 Vault 多版本/大文件 | 待起草 | W2 前 |
| ADR-023 | 删除传播、备份加密与恢复演练 | 待起草 | W5 前 |
| ADR-024 | 模型网关与数据外传审批 | 待起草 | W6 前 |
| ADR-025+ | 十二大领域逐域独立 ADR | 待起草 | W7 各域启动前 |

## 6. 授权门槛与执行纪律

每项操作须获得 Owner **针对该次操作**的明确授权（一次授权不等于永久授权）：

1. `pnpm build` / `build:*`、Docker 镜像构建与 `compose up/down/restart`；
2. 任何数据库迁移、回填、生产数据写入或 `lifeos_worker` 角色 provision；
3. 连接、扫描、探测 NAS 上的其他容器、服务或目录（包括核实 `lifeos` Compose 项目）；
4. 依赖变更与 `pnpm-lock.yaml` 更新（只能在 Mac runtime 安装，锁文件由 NAS 源码管理）；
5. Git commit / push（由 Owner 决定）。

**NAS 运行库保护**：所有新迁移先在独立隔离空库（合成数据）演练并核对预检/回滚脚本；严禁以 `down -v` / `--volumes` / `--reset` 回退；发现 NFS 超时、只读、文件锁或 rename 异常立即停止写操作。

## 7. 风险与限制

- `PROJECT_STATUS.md` 最后更新于 2026-12-22，而 HEAD 已含 `4c056ce`、`97176f7` 等提交；且 Owner 陈述 `lifeos` Compose 已在 NAS 运行，与文档「`nas-prod` 未部署」不一致。**需先核对运行态与文档，避免基于过期基线做迁移决策。**
- `WB-R2A` 迁移草案未经 PostgreSQL 解析验证；W1 空库演练时可能需修正语法/约束。
- `lifeos_worker` 角色在部署层尚未创建；RLS 草案依赖该角色 provision。
- 蓝图粗估 V0.1 全量约 47–51 人日；本路线图中 W1–W6 覆盖 V0.1 剩余能力，W7 属后续版本扩展，范围与顺序可由 Owner 调整。

## 8. 建议的下一步（需 Owner 决策）

1. 确认是否批准 ADR-018/019/020（含 `WB-R2A_DELIVERY.md` §2 的 5 项映射决策）。
2. 授权一次**只读**运行态核对：核实 NAS `lifeos` Compose 的镜像版本、数据卷位置与备份现状（不修改、不重启）。
3. 授权在隔离空库执行 W1 的 0007/0008/0009 预检与演练；通过后再决定是否授权写入 `lifeos` 运行库。
