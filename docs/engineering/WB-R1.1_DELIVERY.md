# WB-R1.1 交付报告

**日期：** 2026-12-22
**任务：** 依据 REVIEW-P4-02 关闭 P0-A、P0-B、P1-A、P1-B、P1-C（`02_WB-R1.1_EXECUTION.md`）
**交接基线：** `dev @ 5973a25`（最近一次独立审查基线）
**当前源码位置：** NAS `LifeOS_App`（唯一规范源码）；Mac runtime 仅用于检查/运行
**证据级别说明：** 本报告中的“通过”均为 WorkBuddy 在指定环境中实际运行的结果，**不是 GPT 独立复验通过**；mock/模拟与真实隔离库验证分别标注。
**后续更新（18:42）：** Owner 随后指示运行 P08，已在隔离库运行整套集成测试：**9 文件 / 75 项全部通过**（含新增 P08）。详见 `WB-R1.1_REVERIFY_REPORT.md`；本报告中所有“P08 未运行”的表述均以该报告为准。

## 1. 当前仓库与 DevBridge 状态（2026-12-22 18:36 +08:00）

| 项目 | 状态 |
|---|---|
| 分支 | `dev` |
| 当前 HEAD | `a342db171af74eae5ae9c32430469827d36bfc80`（`fix: WB-R1.1 复验整改`） |
| 最近提交 | `a342db1`（WB-R1.1）→ `5973a25`（origin/dev，审查基线）→ `437115d` → `63c8229` → `1e3ca9e` |
| 相对 5973a25 | HEAD 已前进一步（`a342db1`，25 文件 +1494/−104），提交于收到本交接包之前、在 Owner 当轮明确批准提交之后；**未 push**，`origin/dev` 仍为 `5973a25` |
| 工作树 | 补充 5 个文件的未提交改动（+311/−2）：导出权限边界/开放区间/迟到结果回归测试与 `exportOutcomeApplies` 小助手；因“不自动 commit/push”未提交；另新增本交付文档与复验报告（未提交） |
| DevBridge | NAS NFS 挂载正常；源码/运行镜像 11/11 工作空间配置完整；最近同步 2026-12-22 18:16；锁文件一致；Node 26.15.1 / pnpm 12.30.1 |
| 仓库红线 | 未触碰演示库、未执行 migration、未访问真实资料/密钥/.env；本轮交接后未执行 build/Docker/重启/部署 |

> 透明说明：RBAC/导出/时间轴的修复与首次集成运行发生在收到交接包之前（当时 Owner 已单独批准隔离库窗口、提交、重建镜像并重启 `lifeos-local`）。收到交接包后，我重新核对了当前 HEAD/工作树/DevBridge，补读了全部交接文档，并按 `02_WB-R1.1_EXECUTION.md` 的覆盖清单补齐了缺口测试与文档；本轮没有新增 commit、build、Docker 或数据库操作。当前运行中的 `lifeos-local` 镜像早于本轮未提交的 5 个文件（行为等价，仅少测试与 `exportOutcomeApplies` 包装）。

## 2. 变更文件

### 2.1 已提交（`5973a25..a342db1`，25 文件 +1494/−104）

**后端 / 共享包**
- `apps/api/src/core/core.service.ts`：导出逐对象组合校验（READ+EXPORT）；时间轴游标改用 `sortTimelineAt`；`isTimelineCursor` 改判 `sortAt`。
- `apps/api/src/core/cursor.ts`：时间轴游标 `s` 改为本地排序戳（可空）并严格校验；移除未使用辅助函数。
- `packages/database/src/core-repository.ts`：`sortTimelineAt` 投影、共享表达式 `TIMELINE_SORT_TS`、统一 `ORDER BY ... NULLS LAST, updated_at DESC, id DESC` 与 keyset WHERE、`TimelineCursor {sortAt,updatedAt,id}`；类型守卫改判 `sortAt`。
- `packages/contracts/src/index.ts`：导出 `DISPLAY_TIMEZONE='Asia/Shanghai'`。

**前端**
- `apps/web/src/behavior.ts`：`EntryTimeDraft` 三态（未触碰/修改/清空）、`createExportGate`/`exportSessionKey`。
- `apps/web/src/format.ts`：固定时区 `formatEntryTime`/`formatDateTime`/`formatDate`；`entryTimelineYear`。
- `apps/web/src/views/InboxView.vue`：编辑弹窗接入时间草稿与原文提示。
- `apps/web/src/views/ProfileView.vue`：导出绑定会话/空间/序号门禁，切空间、会话变化、离开页面失效。
- `apps/web/src/views/TimelineView.vue`：分组改用 `entryTimelineYear`。

**测试**
- `tests/unit/timeline-time.test.ts`（新增，6 项）
- `tests/unit/permissions.test.ts`（+3 项）
- `tests/unit/frontend-behavior.test.ts`（+6 项）
- `tests/integration/permissions-api.test.ts`（+P07）
- `tests/integration/pagination-export.test.ts`（+L04）

**文档 / 草案（均未执行迁移）**
- `docs/engineering/WB-R1.1_REVIEW_REMEDIATION.md`（报告）
- `docs/engineering/WB-R1_REVIEW_REMEDIATION.md`（第 7 节保留卷回滚修正）
- `docs/engineering/WB-R2_DESIGN_DRAFT.md`
- `docs/engineering/migrations/WB-R2-0008_entity_event_source_revision.draft.sql`、`WB-R2-0008_rollback.sql`
- `docs/engineering/migrations/WB-R2-0009_ops_job_outbox.draft.sql`、`WB-R2-0009_rollback.sql`
- `docs/engineering/migrations/README.md`
- `docs/engineering/PROJECT_STATUS.md`、`PHASE4_TASKS.md`、`TEST_STRATEGY.md`

### 2.2 未提交补充（工作树，5 文件 +311/−2）

| 文件 | 变更 | 对应交接清单 |
|---|---|---|
| `tests/unit/permissions.test.ts` | +3 项策略单测：ALLOW/DENY 冲突、过期/撤销 DENY 不生效、过期/撤销 WORKSPACE DENY 不生效 | P0-A 冲突/过期/撤销 |
| `tests/unit/frontend-behavior.test.ts` | 六精度 `rawText` 表新增 INTERVAL 开放起点与开放终点；新增 A→B 与退出后迟到成功/迟到失败模拟（下载/通知/错误计数为 0） | P0-A/P1-B/P1-C |
| `apps/web/src/behavior.ts` | 新增 `exportOutcomeApplies(gate,ticket,origin)` 包装 | P1-C |
| `apps/web/src/views/ProfileView.vue` | 使用 `exportOutcomeApplies` 做下载前最终校验 | P1-C |
| `tests/integration/permissions-api.test.ts` | 新增 P08：ALLOW/DENY 冲突、过期 DENY、撤销 DENY、过期/撤销 WORKSPACE DENY、撤销后原件仍可导出并校验（18:42 已运行通过） | P0-A 覆盖补强 |
| 本文件 `docs/engineering/WB-R1.1_DELIVERY.md` | 交付报告（新增） | 交付 |

## 3. 根因与修复

### P0-A 导出权限
- **根因**：`exportWorkspace` 只对工作空间调用 `canAccessWorkspace(EXPORT)`，对象循环只用 `canReadEntry`/`canReadDocument` 判断 READ，未对每个对象检查 EXPORT；对象级 DENY EXPORT 无法阻止进入导出包。
- **修复**：新增 `canExportEntry`/`canExportDocument`，每个对象须同时通过 `canAccess(..., 'READ', 'core.content.read')` 与 `canAccess(..., 'EXPORT', 'core.export')`。不通过者不进入 `entryRecords`/`documentRecords`，因此不进入正文、JSONL/Markdown/CSV、metadata、manifest、计数，也不会读取原件。策略保持新策略默认拒绝、DENY 优先、过期/撤销失效；非 Owner 仍无法导出。
- **覆盖**：P07（已运行）覆盖 INBOX/EVENT/DOCUMENT 的 READ-only 与 EXPORT-only DENY、WORKSPACE DENY、带原件导出且被拒原件已删除仍成功（证明未打开文件）；P08（18:42 已运行通过）补 ALLOW/DENY 冲突、过期 DENY、撤销 DENY、过期/撤销 WORKSPACE DENY；单元 `permissions.test.ts`（已运行）覆盖上述策略语义。

### P0-B 回滚文档
- **根因**：`WB-R1_REVIEW_REMEDIATION.md` 第 7 节将 `pnpm docker:down -- --reset` 列为回滚步骤，会删除命名卷（数据库与文件库）。
- **修复**：删除该建议，明确禁止 `--reset`/`--volumes`/`down -v` 作为版本回退；分列“保留卷正常回退”（先核查备份与 schema 兼容、成对回退 api/web、验证 health/登录/数据计数）与“销毁重建演示基线”（独立授权流程）。未执行任何 Docker 命令。

### P1-A 时间轴跨年/分组/排序/游标
- **根因**：
  1. 数据库时间轴排序只用 `COALESCE(start_date, '-infinity')`，INSTANT 的 `start_date` 为空，与 UNKNOWN 混在同一末尾区间且没有本地事件时刻排序；
  2. 前端 `entryTimelineYear` 用 `occurredAt.slice(0,4)`（UTC 年份），显示 `formatEntryTime` 用设备本地时区，跨年时刻分组为 2025 而显示为 2026-01-01；
  3. 游标只携带 UTC `startDate`，无法表达 INSTANT 本地排序键。
- **修复**：固定展示时区 `Asia/Shanghai`（`packages/contracts` `DISPLAY_TIMEZONE`）；仓储定义 `TIMELINE_SORT_TS`（INSTANT→`occurred_at AT TIME ZONE 'Asia/Shanghai'`；YEAR/MONTH/DAY/INTERVAL→`start_date::timestamp`；其余 NULL），SELECT、ORDER BY、keyset WHERE 全部使用同一表达式；`ORDER BY TIMELINE_SORT_TS DESC NULLS LAST, updated_at DESC, id DESC`，未知与开放起点区间在末尾并在游标中用 NULL 分支；`TimelineCursor {sortAt,updatedAt,id}`；前端 `formatEntryTime`/`formatDateTime`/`formatDate` 与 `entryTimelineYear` 使用相同时区。
- **过程中发现并修复**：`isTimelineCursor` 类型守卫仍判断旧字段 `'startDate' in cursor`，导致时间轴游标被误编码为 entries 游标。首次隔离库运行 3 项失败（时间轴第 2 页 400、跨模式反向游标未拒绝），改为 `'sortAt' in cursor` 后全部通过。
- **覆盖**：`timeline-time.test.ts`（已运行）覆盖跨年显示/分组（`2025-12-31T16:30Z`→`2026 年 1 月 1 日 00:30`、年份 2026）、同日不同时刻、YEAR/DAY/INTERVAL/UNKNOWN、游标往返与非法格式；L04（已运行）覆盖跨年 INSTANT 两组、同日不同时刻、同时间戳两条、DAY 与 INSTANT 混排、开放起点区间与 UNKNOWN 置后、相同 `updated_at`、limit=2 多页无漏无重。

### P1-B 时间原文保留
- **根因**：`entryDateForInput` 把 YEAR/MONTH/DAY 转为日期字符串、UNKNOWN 转为空串，`buildEntryEditPayload` 只发送字符串或省略 `date`，仅改标题时 `rawText`（如“约在2018年”“学生时代”）与完整对象丢失。
- **修复**：`behavior.ts` 新增 `EntryTimeDraft` 三态：`createEntryTimeDraft`/`updateEntryTimeText`/`clearEntryTimeStructured`/`entryTimeDraftToPayload`；未触碰时回传完整原 `LifeEventTime` 对象（含 `rawText`、精度、边界/时区/发生时刻），修改日期文本才发送新日历串，主动清空（输入清空或“改为手动填写时间”）不发送 `date` 变为 UNKNOWN。`InboxView.vue` 接入草稿并在日期未改动时显示原文保留提示；后端 `parseStructuredTime` 已接受六种精度的带 `rawText` 对象，无需放宽校验。
- **覆盖**：`frontend-behavior.test.ts`（已运行）覆盖六种精度 + INTERVAL 开放起点/开放终点，仅改标题后 `parseUpdateEntryBody` 往返完全等于原对象；修改日期文本后按新精度重建且丢弃旧 `rawText`；UNKNOWN 与 INSTANT 显式清空。既有 `idempotency-time` R05/R06 保留。

### P1-C 迟到导出
- **根因**：`ProfileView.confirmExport` 未绑定请求序号/会话/空间；A 空间发起、切到 B 后返回的 A 数据仍会创建 Blob、触发下载和提示。
- **修复**：`createExportGate` + `exportSessionKey`（主体 ID + csrfToken）+ `exportOutcomeApplies`；导出发起绑定 `{seq, workspaceId, sessionKey}`；空间切换、会话变化、`onBeforeUnmount` 均 `invalidate` 并复位弹窗/导出中状态；响应返回在创建 Blob、下载、成功通知及失败提示前复核，失效响应静默忽略；`origin.sessionKey===''` 永不通过。
- **覆盖**：`frontend-behavior.test.ts`（已运行）覆盖 A→B、A→B→A、退出/会话替换、空会话、新请求正常生效；模拟迟到成功（不下载不通知）与迟到失败（不显示错误）计数均为 0。属行为纯函数/模拟测试，**未做真实浏览器交互验证**。

## 4. 测试命令与原始统计

### 4.1 本次交接审阅后实际执行（允许范围，2026-12-22 18:35–18:36）

```text
bash scripts/devbridge/devbridge.sh sync
  -> [devbridge] 已单向同步 NAS -> Mac runtime

pnpm typecheck
  -> pnpm -r typecheck：11 个工作空间全部 Done
  -> tsc --noEmit -p tsconfig.core.json：通过（退出码 0）

pnpm lint
  -> tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.core.json：通过
  -> prettier --check ...：All matched files use Prettier code style!

pnpm test
  -> Test Files  12 passed (12)
  -> Tests       96 passed (96)
  文件：frontend-behavior 22、permissions 19、time 10、credential 10、
        test-db-guard 6、timeline-time 6、cookie 5、auth-store 4、
        login-rate-limiter 4、posix-storage 4、storage 4、ui-sensitivity 2
```

### 4.2 隔离库集成测试（Owner 指示运行 P08，2026-12-22 18:42）

```text
bash scripts/test/run-integration.sh
  18:12 第 1 次：Tests 3 failed | 71 passed (74)  -> 根因：isTimelineCursor 仍判 'startDate'
  18:14 修复后：Test Files 9 passed (9) | Tests 74 passed (74)
  18:42 含 P08：Test Files 9 passed (9) | Tests 75 passed (75)
  隔离库 lifeos_test_mxykqz2i_22c4b0 结束后由运行器 drop；未触碰演示库/Docker 卷
  文件：health 3、permissions-api 8（P01–P08）、pagination-export 9（L01–L04、E01–E04）、
        idempotency-time 6、iam 17、auth 11、auth-api 14、core 4、core-api 4
```

- P08 已实际运行通过，本轮无集成未运行项（仅浏览器 E2E/迁移/build 等仍不在允许范围）。
- 合计已执行自动化测试：单元 12 文件 / 96 项 + 集成 9 文件 / 75 项 = **21 文件 / 171 项通过**。
- 既有 76 项单测（5973a25 基线）全部保留未删；1001 条分页/导出覆盖（L01/E04 等）保留且修复后集成通过。

### 4.3 未运行项

| 项目 | 原因/状态 |
|---|---|
| 新一轮隔离库集成（含 P08） | 已按 Owner 指示于 18:42 运行：9 文件 / 75 项通过 |
| 真实浏览器 E2E / 视觉回归 | 未执行；P1-C 为行为模拟，非浏览器交互；`lifeos-local` 当前镜像早于未提交补充 |
| 本轮 build / Docker 镜像重建 / 重启 / 部署 | 禁止；当前运行镜像来自此前 Owner 批准的重建（`lifeos-api:local` `c45509ab3b19`、`lifeos-web:local` `cf3c7bb398d7`、`lifeos-db-init:local` `000d7efd59d1`），不含本轮 5 个未提交文件 |
| 任何 migration / 预检 / 回滚脚本执行 | 未执行；`WB-R1-0007`、`WB-R2-0008/0009` 均为草案 |
| 备份恢复演练、性能基准、Worker/Outbox、AI | 未实现/未运行（属后续阶段） |

## 5. 影响分析

- **数据**：无 schema 变更、无数据迁移或清库；迁移草案仅文档，未执行。
- **安全/权限**：策略本身未改（默认拒绝、DENY 优先、敏感上限、撤销/过期）；导出对每个对象额外要求 EXPORT，收紧而非放宽；非 Owner 仍不可导出；被拒原件不读取；无凭据/密钥访问。
- **性能**：时间轴排序增加 `CASE` 表达式，未新增索引（现有 `(workspace_id, start_date DESC, updated_at DESC)` 不能完全覆盖新键，数据量大时可能排序开销上升）；同步导出仍在内存拼接完整包（含原件 Base64），属已知容量风险，需后续后台任务解决；不影响现有功能正确性。
- **API/兼容性**：
  - 时间轴排序改为固定 `Asia/Shanghai` 事件时间，未知与开放起点区间置后；旧时间轴游标（`s` 为 UTC 日期）现在返回 `400 INVALID_CURSOR`，客户端重取第一页即可。其他游标（entries/documents/search）不变。
  - 导出响应结构与确认/鉴权接口不变；对象级 DENY 生效属预期收紧。
  - `PATCH /entries/:id` 的 `date` 接受完整 `LifeEventTime` 对象；未触碰时前端原样回传，含 `rawText`。
  - `admin`/其他模块未改；无新增 npm 依赖。
- **文档**：`WB-R2_DESIGN_DRAFT.md` 与 `WB-R2-0008/0009` 仅为设计与迁移草案，**不计为 WB-R2 实现**；未开始 WB-R2 迁移或代码。

## 6. 保留卷回滚方案

1. **禁止** `docker compose down -v`、`--volumes`、`down.sh --reset` 或任何卷删除作为版本回退；这些只用于明确丢弃演示数据的独立授权流程。
2. 正常回退前核查：可用的数据库+原件一致性备份（并在空目标验证可恢复）与当前 schema 对目标旧版本的兼容性。
3. 保持 PostgreSQL 与文件库命名卷不动，仅成对回退 `api`/`web` 镜像（旧 Web 与旧 API 配套，不与新版混用）；`db` 与已应用迁移不自动回退。
4. 若旧版本不能兼容当前 schema，应走已批准的迁移回滚脚本或在隔离目标恢复备份后再切换，不得直接覆盖现有卷。
5. 回退后验证 `/api/v1/health/ready`、登录、列表/时间轴分页（新游标重新获取）与数据计数。
6. 代码回退：`a342db1` 可按提交回退或按文件还原；本轮 5 个未提交测试/小助手可直接还原，不影响数据。迁移草案从未执行，无需数据回滚。

## 7. 剩余风险与待办（等待 GPT 独立复核）

1. **P08 已执行通过（18:42）**：接口级导出冲突/过期/撤销边界在隔离库通过（集成 9 文件/75 项）；仍待 GPT 独立复核。
2. **真实浏览器未复验**：P1-C 与编辑三态为纯函数/模拟测试；`lifeos-local` 镜像不含本轮 5 个未提交文件（仅测试与 `exportOutcomeApplies` 包装，运行语义相同）。
3. **未提交改动**：按规则未 commit/push；`a342db1` 亦未推送，`origin/dev` 仍为 `5973a25`。待 Owner/GPT 复核后决定提交与推送。
4. **时间轴索引**：新排序键尚无匹配表达式索引，后续可在 WB-R2 迁移中评估加索引（需审阅）。
5. **同步导出内存容量**：未在 WB-R1.1 改变；正式导入真实资料前需限制同步导出大小并改为后台任务（WB-R4），现有大导出风险仍存在。
6. **文档重复**：`WB-R1.1_REVIEW_REMEDIATION.md`（实现报告）与本 `WB-R1.1_DELIVERY.md`（交接交付报告）并存；若 GPT 只需一份，可后续合并，不影响代码。
7. **WB-R2**：仅准备设计/迁移草案（`docs/engineering/WB-R2_DESIGN_DRAFT.md` 等），未开始实现或迁移；等待 WB-R1.1 独立复核通过后再进入 WB-R2A 映射/ADR/OpenAPI 草案。

## 8. 停止点

已完成 WB-R1.1 交付并停止；按 Owner 指示运行 P08 于隔离库（运行器创建并 drop `lifeos_test_*`，未触碰演示库）；未开始 WB-R2，未执行 build、migration、演示/生产库建删清表、Docker/重启/部署或自动 commit/push。等待 GPT 独立复核。
