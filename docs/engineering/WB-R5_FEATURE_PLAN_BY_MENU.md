# WB-R5 · 按 V2.0 菜单结构的具体功能开发规划

- **状态：** 规划（待 Owner 逐批授权实施）
- **日期：** 2026-12-25
- **依据：**
  - 《个人生命操作系统（LifeOS）· 总体设计方案 V1.0》
  - 《知生 · LifeOS 第二阶段：产品需求与工程架构设计 V2.0》（第一篇 PRD、第二篇 2.1 完整系统菜单、第三篇数据库、第四篇技术架构、第六篇 API、第九篇验收）
  - 已确认的前端信息架构骨架 `apps/web/src/menu.ts`（五大分组 / 25 项菜单）
  - 当前实现基线：迁移 `0001–0011`（31 张表）、`apps/api` 约 30 个核心端点、前端分组目录与蓝图页，NAS `lifeos` Compose 已部署并健康
- **与 WB-R4 的关系：** WB-R4 按 W1–W8 技术波次组织；本文以 Owner 确认的菜单结构为索引，把每项菜单拆成「目标功能 → 后端依赖 → 验收要点 → 所属批次」，作为 W3 剩余 + W4–W8 的细化执行表。

## 1. 实施原则

1. **先收口 V0.1 底座，再按版本递进**：标为 V0.1 的菜单优先于 V0.2–V1.0+；先打通数据写入与读取闭环，再扩展新领域。
2. **每项菜单按「后端迁移/API → 前端页面 → 测试 → 本地验证 → NAS 部署」闭环**，不堆空白页面。
3. **权限与安全前置**：所有新表沿用 `(workspace_id, id)` 组合外键、RLS 与 `@lifeos/permissions` 双层校验；S3/S4 领域必须先完成敏感等级与授权评审。
4. **无 AI 可用**：核心录入、浏览、检索、导出不依赖模型服务；AI 相关能力集中在批次 B/D，逐次授权外传。
5. **授权门槛沿用 WB-R4 §6**：数据库迁移、镜像构建、NAS 部署、ADR 批准、Git 提交均需针对该次操作的明确授权。

## 2. 批次总览

| 批次 | 对应版本 | 覆盖菜单 | 前置条件 | 交付形态 |
|---|---|---|---|---|
| **A · V0.1 收口** | V0.1 | 生命首页、统一收件箱、人生档案、生命时间轴、记忆与日记、永久资料库、权限与安全、备份与恢复、系统设置 | 当前已确认结构；W1–W3 后端底座 | 前两大块真正可用，无 AI 也能完整记录/浏览/导出 |
| **B · V0.2 第二大脑** | V0.2 | AI 私人助手、个人知识库、模型与插件 | 批次 A；ModelGateway 与外传审批 ADR | 引用式问答、知识沉淀、模型可替换 |
| **C · V0.3 数字中台** | V0.3 | 待办与日历、人生目标、决策与复盘、创造与运营、数字基础设施 | 批次 A；LifeLink 接入规范 | 规划执行闭环与现有运营系统只读接入 |
| **D · V0.4 智能体平台** | V0.4 | 智能体中心、自动化工作流、世界与趋势 | 批次 B/C；ADR-024 权限等级与紧急停止 | 受控 Agent、审批流、主动简报 |
| **E · V0.5 人生管理** | V0.5 | 事业与职业、财富与资产、健康与生命、家庭与关系 | 批次 A；各敏感域独立 ADR | 专业 schema 与 S3 授权策略 |
| **F · V1.0+ 传承** | V1.0+ | 生命与传承 | 批次 E；法律文件与可信人机制 | 自传、家族历史、数字遗产交接 |

## 3. 逐项功能清单（按五大分组）

### 3.1 个人工作台

| 菜单 | 版本 / 现状 | 目标功能 | 后端依赖（缺口） | 验收要点 | 批次 |
|---|---|---|---|---|---|
| 生命首页 | V0.1 / 已实现 | 今日摘要、待整理入口、最近回忆、备份状态卡、快速记录 | 扩展 `DashboardSummary`（当前仅 `inboxCount/timelineCount/documentCount/recent`），补「待整理数」「最近备份状态」 | 卡片真实反映数据；无 AI 正常 | A |
| 统一收件箱 | V0.1 / 已实现 | 列表、来源、状态、预览；接受 / 编辑 / 拒绝 / 删除审核流 | 已有 `vault.inbox_item` 与 `GET/POST /inbox-items`；**缺** `POST /inbox/:id/review` 审核状态机与前端接入 | 幂等提交、审核状态可追溯、删除同步清理索引 | A |
| AI 私人助手 | V0.1 / 规划中 | 只读问答、引用绑定 `revision_id`、点击引用再授权、资料不足拒答 | `agent.*` 表、`ModelGateway` 实现、SSE `/runs/:id/events`、S2/S3 逐次外传审批 | 回答可追溯原文；日志不含完整 prompt 与私人正文；断外网核心功能不受影响 | B |
| 待办与日历 | V0.3 / 规划中 | 日程、待办、重复事项、日历视图 | `planning.*` 表、任务 API | 与时间轴事件可互相关联 | C |

### 3.2 我的过去 · 记忆

| 菜单 | 版本 / 现状 | 目标功能 | 后端依赖（缺口） | 验收要点 | 批次 |
|---|---|---|---|---|---|
| 人生档案 | V0.1 / 规划中 | 基础档案、人生阶段、重要经历、荣誉成就、关联资料 | 已有 `core.entity/event/source/revision`、`core.person/place/relation`、`GET /entities`；**缺** `core.profile`、`GET/POST /events`、`/entities/:id/revisions`、`/entities/:id/restore` | 时间精度可见（未知显示「时间待确认」）、来源可追溯、版本可恢复 | A |
| 生命时间轴 | V0.1 / 已实现 | 年份导航、过滤器、事件卡、展开来源、新建事件 | 数据源从旧 `core.entry` 切换至 `core.event`；消费 `GET /timeline` | 1 万实体/5 万关系基准下 P95 ≤ 500ms；时间区间与精度正确显示 | A |
| 记忆与日记 | V0.1 / 规划中 | Markdown 编辑器、分类、版本历史、对比与恢复 | 已有 `memory.entry/entry_revision`、`GET/POST /memories`、`PATCH /memories/:entityId`（乐观锁 409）；**缺**版本列表与恢复端点 | 并发编辑 409、历史版本不可被普通接口覆盖 | A |
| 个人知识库 | V0.2 / 规划中 | 知识条目、技能、思想、灵感、语义检索、Trilium 适配器 | `search.chunk / embedding / index_job`、中文分词实测、Trilium 导入连接器 | 检索结果有来源定位；敏感等级抑制检索 | B |
| 永久资料库 | V0.1 / 部分实现 | 多版本追加、删除/改名、流式下载、下载再授权、关联对象 | 已有 `DocumentsView` 与 `/documents`；`vault.blob/document/document_version/attachment` 已建；**缺**多版本写入 API、`POST /uploads`、下载再授权与 `/vault/documents` 前端接入 | 上传/导出 SHA-256 一致；中断可重试；跨空间不可引用 | A |

### 3.3 我的现在 · 生活

| 菜单 | 版本 / 现状 | 目标功能 | 后端依赖（缺口） | 验收要点 | 批次 |
|---|---|---|---|---|---|
| 事业与职业 | V0.5 / 规划中 | 履历、项目档案、技能图谱、成果、工作记录 | `career.*` 独立 schema 与权限矩阵 | 工作数据与个人数据隔离，禁未经授权外传公司资料 | E |
| 财富与资产 | V0.5 / 规划中 | 收支、固定资产、金融资产、负债、保险、家庭财务 | `finance.*`、S3 加密与逐次确认 | 禁止 AI 自动交易/转账/支付；专项授权评审先行 | E |
| 健康与生命 | V0.5 / 规划中 | 体检、病历、用药、睡眠、运动趋势 | `health.*`、S3 策略、后续 HealthKit 授权 | 不替代医生诊断/用药决定 | E |
| 家庭与关系 | V0.5 / 规划中 | 家庭成员档案、共同项目、纪念日、家庭相册/故事 | `family.*`、家庭成员授权；复用 `core.person/place/relation` | 涉及他人隐私需取得同意，不无条件收集 | E |
| 创造与运营 | V0.3 / 规划中 | 国风、见微、听沚统一入口、项目档案、素材与运营记录 | `integration.connector/sync_cursor/external_mapping`；LifeLink L1 入口 + L2 只读同步 | 不改现有运营系统数据库；见微与原账号严格隔离 | C |
| 数字基础设施 | V0.3 / 规划中 | 设备、Docker 服务、域名、订阅、运行与备份状态 | `integration.*` + 运维只读连接器 | 密码/私钥/API Key 留在独立凭据库，不进知识库与向量索引 | C |

### 3.4 我的未来 · 成长

| 菜单 | 版本 / 现状 | 目标功能 | 后端依赖（缺口） | 验收要点 | 批次 |
|---|---|---|---|---|---|
| 人生目标 | V0.3 / 规划中 | 长期方向、10 年 / 3–5 年 / 年度 / 月周 / 今日行动 | `planning.goal/task/habit` | 进度与目标可追溯，不把过去选择固化为未来限制 | C |
| 决策与复盘 | V0.3 / 规划中 | 决策日志：背景、备选方案、预期、理由与实际结果 | `planning.decision` | 支持复盘检索，不覆盖历史判断 | C |
| 世界与趋势 | V0.4 / 规划中 | 趋势档案、判断记录与后续验证、选题来源 | `world.*` + 情报 Agent | 结论与当初判断可对照 | D |
| 生命与传承 | V1.0+ / 规划中 | 自传、家庭历史、信件、数字资产清单、交接说明 | `legacy.*` + 正式法律文件与可信人确认 | 通用文件格式可读；不因长时间未登录自动解锁 | F |

### 3.5 智能与系统

| 菜单 | 版本 / 现状 | 目标功能 | 后端依赖（缺口） | 验收要点 | 批次 |
|---|---|---|---|---|---|
| 智能体中心 | V0.4 / 规划中 | 主控与专业 Agent、A0–A5 权限等级、全局紧急停止 | `agent.*`、权限网关、执行状态机 | 权限执行逻辑独立于模型推理；危险操作执行前确认 | D |
| 自动化工作流 | V0.4 / 规划中 | 定时任务、审批、受控执行、故障重试 | 已有 `ops.outbox/job/worker_heartbeat`；**缺**工作流定义与审批状态机 | 至少一次交付幂等；外部超时先查状态不无限重试 | D |
| 模型与插件 | V0.2 / 规划中 | 供应商注册、能力声明、健康检查、预算、插件协议 | `agent.model_provider`、`ModelGateway` 适配器 | 本地模型故障不得未经同意自动降级云端 | B |
| 权限与安全 | V0.1 / 部分实现 | 会话管理、成员/授权管理、安全策略、审计 | 已有 `iam` 6 表、RLS、`@lifeos/permissions`、`GET /audit`；**缺**会话轮换、成员邀请与授权界面 | 越权与敏感外传测试通过；权限覆盖搜索/统计/下载/历史版本 | A |
| 备份与恢复 | V0.1 / 部分实现 | 加密离线/异地备份、一致性校验、空白实例恢复演练 | 已有 `POST /export`；**缺** ADR-023、`vault.backup_run`、pg_dump + Restic、3-2-1-1-0 | 实测 RPO ≤ 24h、RTO 目标；严禁 `down -v` 回滚 | A |
| 系统设置 | V0.1 / 已实现 | 外观主题、菜单显示范围、模块状态；后续通知/免打扰/暂停记录 | 已完成 `SettingsView.vue` | 主题与偏好持久化；离线队列加密且需确认同步 | A |

## 4. 批次 A（V0.1 收口）可立即执行的任务拆分

建议按下列顺序实施，每项完成后独立验证并汇总部署：

| 编号 | 任务 | 依赖 | 主要内容 | 规模 |
|---|---|---|---|---|
| A1 | 首页契约与卡片补齐（**已完成，见 §7**） | 无 | 扩展 `DashboardSummary`，补「待审核收件流」「最近导出归档」卡片 | 小 |
| A2 | 收件箱审核流（**已完成，见 §7**） | A1 | `vault.inbox_item` 审核状态机与 `/inbox-items/:id/review`，前端接入来源/状态/接受·拒绝 | 中 |
| A3 | 人生档案与事件闭环 | W1–W2 内核 | 补 `core.profile`、`/events`、`/entities/:id/revisions`、`/entities/:id/restore`；档案页面与阶段/重要经历 | 大 |
| A4 | 记忆与日记 | A3 | 版本列表与恢复端点；Markdown 编辑器、版本历史/对比/恢复界面 | 大 |
| A5 | 永久资料库多版本 | W2 `vault.*` | `POST /uploads`、多版本写入、下载再授权、删除/改名；`DocumentsView` 接入 `GET /vault/documents` | 大 |
| A6 | 时间轴切换与过滤 | A3 | 年份导航、过滤器、展开来源；数据源切换 `core.event` | 中 |
| A7 | OpenAPI 3.1 契约与 SSE 状态通知 | A2–A6 | 规范空间路径契约测试、只读状态 SSE（不含私人正文） | 中 |
| A8 | 权限与安全 + 备份恢复基线 | A1–A7 | 会话/授权界面；ADR-023、pg_dump + Restic、恢复演练；AT-001..015 与 E2E | 大 |

## 5. 验收与门禁

- **V2.0 第九篇 12 项验收**作为 V0.1 正式使用资格门槛：独立运行（关 AI）、原始数据 SHA-256 一致、权限隔离、历史可追溯、引用可核查、模型可替换、异常可恢复、删除有效、完整灾难恢复、旧系统无影响、数据可迁移、资源可控制。
- **批次门禁**：每批 A→F 结束后形成可验证交付，本地 typecheck/lint/单元/集成/构建通过，再由 Owner 决定是否部署 NAS；不自动进入下一批。
- **部署纪律**：镜像须为 `linux/amd64`（NAS x86_64）；先备份运行库与部署目录，严禁 `docker compose down -v` / `--volumes` / `--reset` 回退。

## 6. 建议的下一步

从**批次 A（V0.1 收口）**开始，按 A1 → A2 → A3 → A4 → A5 → A6 → A7 → A8 顺序推进；每完成 2–3 项做一次本地验证与 NAS 部署，便于你持续看到真实页面与数据闭环。批次 A 完成后，「个人工作台」「我的过去 · 记忆」才达到 V0.1 设计目标，再依次进入 B–F。

## 7. A1 + A2 落地与 NAS 部署记录（2026-12-25，已完成）

- **A1 首页契约与卡片**：`DashboardSummary` 新增 `pendingReviewCount`、`lastExportAt`；`dashboard()` 统计 `vault.inbox_item` 待审条目与 `EXPORT_CREATE` 最近时间；`HomeView.vue` 新增「待审核收件流」「最近导出归档」两张统计卡（`stat-grid` 调整为 3 列）。完整离线备份仍属 A8，`lastExportAt` 仅反映最近导出归档。
- **A2 收件箱审核流**：新增迁移 `0012_inbox_review_audit.sql`（审计动作白名单加入 `INBOX_ITEM_REVIEW`）；`extension-repository.ts` 增加待审计数、最近导出查询、按 ID 查询与条件状态更新，`listInboxItems` 增加显式 `workspace_id` 过滤；`CoreService.reviewInboxItem` 在同一事务内完成「接受→创建 `core.entry`（INBOX）→状态置 ACCEPTED→审计」或「拒绝→状态置 REJECTED→审计」，重复审核返回 409；`CoreController` 新增 `POST /api/v1/inbox-items/:id/review`（200）；`extension-validation.ts` 新增请求体校验；`InboxView.vue` 新增「收件流审核」面板与接受编辑/拒绝对话框；`apps/web/src/api.ts` 新增 `fetchInboxItems`、`reviewInboxItem`。
- **验证**：typecheck 11 工作空间、pnpm lint、Prettier、单元 13 文件/102、集成 13 文件/89（新增 `tests/integration/wb-r5-a1a2.test.ts` 3 项，覆盖 A1 新字段与 A2 接受/拒绝/重复/非法请求）全部通过。
- **NAS 部署**：更新前备份 `$HOME/.cache/lifeos/backups/LifeOSDeploy-pre-A1A2-20261225.tar.gz`；以 `linux/amd64` 重构建并导入 `lifeos-api:nas`、`lifeos-db-init:nas`（CLI 云代理大文件持续 `unexpected EOF`，改由极空间 Docker 界面「导入 → 从极空间导入」完成）；同步 `web/site`（`index-CqKIdHvA.js` / `index-C3GzC1-1.css`）与 `db-init` 脚本/迁移；`compose rebuild` 任务 `1798195363887935739` 终态 `completed`，`db-init` 退出码 0 并应用 `0012_inbox_review_audit.sql`，`api` 启动日志含 `/api/v1/inbox-items/:id/review`，`db/api/web` 均 healthy。
- **NAS 冒烟**：经极空间客户端本地代理 `http://127.0.0.1:10009`（Nest 侧可达）执行只读冒烟：`/dashboard` 返回新字段（inboxCount=2、timelineCount=4、documentCount=1、pendingReviewCount=0、lastExportAt=null），`/inbox-items` 返回 0 条，非法 UUID 审核请求返回 400，Web 首页指向新资源 hash，既有演示数据未变。写路径由隔离库集成测试覆盖，未在 NAS 运行库写入测试数据。
- **遗留**：`LifeOSDeploy/import/` 临时镜像 tar（约 339MB）因 NFS 删除权限受限未清理；下一步进入 A3（人生档案与事件闭环）。
