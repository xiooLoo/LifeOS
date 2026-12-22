# WB-R1.1 复验整改交付报告

**日期：** 2026-12-22
**依据：** `LifeOS-Review-5973a25.md`（REVIEW-P4-02，dev @ 5973a25）第 5 节 WB-R1.1
**基线：** commit `5973a25`（含上一轮分页字段文档修正）；本轮改动已获 Owner 批准在隔离库复跑集成测试
**范围与验证：** 仅合成数据；未访问真实资料；集成测试经 Owner 批准在每次唯一创建的 `lifeos_test_*` 隔离库运行并自动 drop，未触碰演示库与 Docker 卷；迁移/构建/部署按后续单独步骤执行

## 1. 整改结论

| 项目 | 状态 | 说明 |
|---|---|---|
| P0-A 导出逐对象授权 | 已修复（集成测试通过） | 每个 INBOX/EVENT/DOCUMENT 对象须同时通过 READ（`core.content.read`）与 EXPORT（`core.export`）判定；任一拒绝即从数据、格式化副本、清单、计数与原件读取中排除 |
| P0-B 回滚说明 | 已修复（仅文档） | 删除 `--reset`/`--volumes` 作为回退步骤；正常回退保留数据卷，成对回退 Web/API，先核查 schema 兼容性与可恢复备份；销毁演示数据拆为独立流程 |
| P1-A 时间轴时区/分组/排序 | 已修复（集成测试通过） | 固定展示时区 `Asia/Shanghai`；数据库排序键、游标与前端分组/显示一致；未知与开放起点区间独立置后 |
| P1-B 时间原文保留 | 已修复 | 前端引入未编辑/修改/主动清空三态草稿，仅改标题时原样回传完整 `LifeEventTime`（含 `rawText`，六种精度） |
| P1-C 迟到导出下载 | 已修复 | 导出绑定会话、空间与请求序号；切换空间（含 A→B→A）、退出/会话替换、离开页面时失效；创建 Blob/下载/通知与错误提示前复核 |
| 后续容量风险 | 已记录，未实施 | 同步导出仍为内存中完整 JSON 响应；待后续后台任务分批写文件（WB-R4 方向） |
| WB-R2 设计与迁移草案 | 已提交草案，未执行 | `WB-R2_DESIGN_DRAFT.md` 与 `docs/engineering/migrations/WB-R2-*`（明确不计为实现） |

## 2. 变更清单

### 2.1 修改文件

| 文件 | 变更 |
|---|---|
| `apps/api/src/core/core.service.ts` | 新增 `canExportEntry`/`canExportDocument`：同时 `canAccess(READ, contentRead)` 与 `canAccess(EXPORT, export)`；导出循环改用二者，排除对象不进入条目/文档数组、格式、清单、计数与原件读取；时间轴游标改用 `sortTimelineAt`；`isTimelineCursor` 类型守卫同步改为 `'sortAt' in cursor` |
| `apps/api/src/core/cursor.ts` | 时间轴游标 `s` 改为本地排序戳（`YYYY-MM-DDTHH:MM:SS.ffffff`，未知为 `null`）并严格校验；移除不再使用的 `isDate`/`DATE_PATTERN` |
| `packages/database/src/core-repository.ts` | `EntryRecord` 增加 `sortTimelineAt`；新增共享表达式 `TIMELINE_SORT_TS`（INSTANT→`occurred_at AT TIME ZONE 'Asia/Shanghai'`，日期/区间→`start_date::timestamp`，其余 NULL）；`SELECT`、`ORDER BY ... DESC NULLS LAST, updated_at DESC, id DESC` 与 keyset WHERE 均使用同一表达式；`TimelineCursor` 改为 `{ sortAt, updatedAt, id }`；`isTimelineCursor` 类型守卫由 `'startDate' in cursor` 修正为 `'sortAt' in cursor` |
| `packages/contracts/src/index.ts` | 导出 `DISPLAY_TIMEZONE = 'Asia/Shanghai'` |
| `apps/web/src/format.ts` | `formatEntryTime`（INSTANT）、`formatDateTime`、`formatDate` 按固定展示时区格式化；新增 `entryTimelineYear(time)` 供时间轴分组（与排序键同口径） |
| `apps/web/src/views/TimelineView.vue` | 分组改用 `entryTimelineYear`，注释改为新排序键说明 |
| `apps/web/src/behavior.ts` | 新增 `EntryTimeDraft` 三态模型：`createEntryTimeDraft`、`updateEntryTimeText`、`clearEntryTimeStructured`、`entryTimeDraftToPayload`；`buildEntryEditPayload` 支持 `timeDraft`（未触碰回传原始对象，修改发新日期串，清空不发 `date`）；新增 `createExportGate`、`exportSessionKey` |
| `apps/web/src/views/InboxView.vue` | 编辑弹窗接入时间草稿：仅改标题保留完整时间与 `rawText`；修改日期文本替换；点击“改为手动填写时间”/清空为显式清除；显示原文保留提示 |
| `apps/web/src/views/ProfileView.vue` | 导出绑定 `createExportGate`（工作空间 + 会话 + 序号）；切空间、会话变化、`onBeforeUnmount` 失效并复位状态；迟到成功不创建 Blob/不下载/不通知，迟到失败不提示 |
| `docs/engineering/WB-R1_REVIEW_REMEDIATION.md` | 第 7 节回滚改为保留卷流程，明确禁止 `--reset`/`--volumes` 作为回退步骤，并列出兼容性/备份检查与验证项 |
| `docs/engineering/migrations/README.md` | 补列 WB-R2 设计/迁移草案（未执行） |
| `docs/engineering/PROJECT_STATUS.md`、`PHASE4_TASKS.md`、`TEST_STRATEGY.md` | 记录 WB-R1.1 状态、测试统计、未运行项与部署镜像状态 |
| `tests/unit/permissions.test.ts` | 新增 3 项：对象级 DENY EXPORT、DENY READ、工作空间 DENY EXPORT 组合 |
| `tests/unit/frontend-behavior.test.ts` | 新增 6 项：六种精度原文保留、修改/清空语义、导出下载门禁（A→B→A、退出/会话替换、空会话） |
| `tests/integration/permissions-api.test.ts` | 新增 P07（已运行通过）与 P08（18:42 已运行通过）：INBOX/EVENT/DOCUMENT × READ-only/EXPORT-only DENY 矩阵、工作空间 DENY、含原件导出且被拒原件文件已删除仍成功（证明未打开） |
| `tests/integration/pagination-export.test.ts` | 新增 L04（已运行通过）：跨年 INSTANT（2025-12-31T16:30Z → 2026 本地）、同日不同时刻、同时间戳、DAY 与 INSTANT 混排、开放起点区间与 UNKNOWN 置后、limit=2 多页与唯一性 |

### 2.2 新增文件

| 文件 | 内容 |
|---|---|
| `tests/unit/timeline-time.test.ts` | 6 项：固定时区跨年显示与分组、同日不同时刻、YEAR/DAY/INTERVAL/UNKNOWN 分组、元数据时间格式、时间轴游标（有/无排序戳）往返与非法/旧格式拒绝 |
| `docs/engineering/WB-R2_DESIGN_DRAFT.md` | WB-R2 设计草案：数据内核（entity/event/source/revision）与 Job/Outbox/Worker、阶段、校验、回滚、测试计划 |
| `docs/engineering/migrations/WB-R2-0008_entity_event_source_revision.draft.sql` | 加性新表/枚举/约束/索引草案（未执行） |
| `docs/engineering/migrations/WB-R2-0008_rollback.sql` | 上述草案回滚（仅删除新增对象） |
| `docs/engineering/migrations/WB-R2-0009_ops_job_outbox.draft.sql` | `ops.outbox`/`ops.job`/`ops.worker_heartbeat` 草案（未执行） |
| `docs/engineering/migrations/WB-R2-0009_rollback.sql` | 上述草案回滚 |
| 本文件 | WB-R1.1 交付报告 |

## 3. 差异摘要

- 本轮基线 `5973a25` 之上共修改 12 个源码/测试文件并新增 1 个单测文件与 5 个文档/草案文件（`git status` 可复核）。
- 关键行为变化：
  1. 导出过滤由“工作空间 EXPORT + 对象 READ”改为“工作空间 EXPORT + 对象 READ 且 EXPORT”。Owner 正常导出（无 DENY）行为不变；对象级 DENY（READ 或 EXPORT）与工作空间 DENY EXPORT 生效。
  2. 时间轴排序键改为 `(Asia/Shanghai 本地排序时刻 DESC NULLS LAST, updated_at DESC, id DESC)`；跨年 INSTANT 归入本地年份，日期型与区间按起始日，未知与开放起点区间统一在末尾。
  3. 时间轴游标格式变化：旧的 `s=<UTC 日期>` 游标将被拒绝（`400 INVALID_CURSOR`），前端直接重新取第一页；其余游标（记录/资料/搜索）未变。
  4. 编辑仅改标题时 PATCH 载荷回传完整原时间对象（含 `rawText`）；修改日期文本则按新日历精度重建；主动清空则不发送 `date` 变为 `UNKNOWN`。
  5. 导出迟到响应不再触发下载或提示；需要跨页面继续导出时应改为带空间归属的后台任务（未实施）。

## 4. 测试原始统计（2026-12-22，本次实跑）

```text
pnpm typecheck
  pnpm -r typecheck：11 个工作空间全部 Done
  tsc --noEmit -p tsconfig.core.json：退出码 0

pnpm lint
  tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.core.json：通过
  prettier --check ...：All matched files use Prettier code style!（退出码 0）

pnpm test（vitest run）
  Test Files  12 passed (12)
  Tests       91 passed (91)
  文件：frontend-behavior 20、permissions 16、time 10、credential 10、
        test-db-guard 6、timeline-time 6、cookie 5、storage 4、
        auth-store 4、login-rate-limiter 4、posix-storage 4、ui-sensitivity 2
  说明：保留原有 76 项既有断言未删减；新增 15 项（frontend-behavior +6、
        permissions +3、timeline-time +6）。
```

```text
bash scripts/test/run-integration.sh（Owner 批准隔离库窗口）
  首次运行：测试 74 项中 3 项失败——全部源于 isTimelineCursor 仍判定旧字段 'startDate'，
            时间轴游标被误编码为 entries 游标（导致时间轴第 2 页 400、跨模式反向游标未拒绝）
  修复后重跑：Test Files 9 passed (9) | Tests 74 passed (74)
  含 P08 复验（18:42）：Test Files 9 passed (9) | Tests 75 passed (75)
  隔离库 lifeos_test_<ts>_<rand> 运行结束已 drop，未触碰演示库与 Docker 卷
  文件：health 3、permissions-api 8（P01–P08）、pagination-export 9（L01–L04、E01–E04）、
        idempotency-time 6、iam 17、auth 11、auth-api 14、core 4、core-api 4
```

**未运行的测试：**

- 浏览器 E2E/视觉验证：未运行（随后按 Owner 批准重建镜像后在浏览器复验）。
- 迁移草案预检/迁移/回滚：未执行。
- 备份恢复演练、Worker/Outbox、性能基准：未实现/未运行。

## 5. 数据、API 与权限影响

- **数据**：无 schema 变更、无数据写入或迁移；`WB-R2-*` 与 `WB-R1-0007` 均为未执行草案。
- **API**：
  - 时间轴列表排序与分页游标语义变化（展示时区固定 `Asia/Shanghai`；旧时间轴游标 400）。
  - 导出响应结构不变，但对象级 DENY 现在生效；导出前对每个对象同时校验 READ 与 EXPORT。
  - 入口 `POST /export` 仍需 `{confirmed:true}`；`PATCH /entries/:id` 的 `date` 支持完整 `LifeEventTime` 对象（含 `rawText`），对六种精度均可往返。
  - 无其他路由/字段变更。
- **权限**：策略本身未改（`@lifeos/permissions` 仍默认拒绝、DENY 优先）；导出调用方改为对每个对象组合 READ + EXPORT 两次判定；非 Owner 仍不可导出。P07 已在隔离库通过，覆盖 INBOX/EVENT/DOCUMENT 的 READ-only/EXPORT-only DENY、工作空间 DENY 与含原件导出不读取被拒原件。

## 6. 兼容性与保留卷的回滚方案

### 6.1 正常代码/镜像回退（保留数据卷）

1. **禁止**将 `pnpm docker:down -- --reset` 或 `--volumes` 作为版本回退：该分支会移除 `lifeos_pgdata` 与 `lifeos_storage` 命名卷，导致数据库与原件丢失。
2. 回退前检查：最近一次可用备份（数据库 + 原件存储）是否存在并在独立空白目标验证过可恢复；当前数据库 schema 是否与目标旧镜像兼容（旧代码可忽略新增列/表/枚举、且无必需新字段）。
3. 保留卷，仅成对回退 `api` 与 `web` 镜像到上一版（旧 Web 与新 API 不可混用），`db` 与迁移保持现状；若旧版无法兼容当前 schema，不得直接回退，应先走已批准的迁移回滚脚本或恢复备份到独立目标再切换。
4. 回退后验证 `/api/v1/health/ready`、登录、列表分页与既有数据计数；确认卷未被删除且数据完整。
5. 仅当明确要丢弃演示数据时，才单独执行 `down.sh --reset`（独立审批、独立流程），与版本回退无关。

### 6.2 代码回退

- 已提交改动可按提交回退或按文件还原/移除新增测试与文档；数据库、卷未受影响，无需数据回滚。
- 回退时间轴游标格式属 API 兼容性变更：旧前端/脚本携带旧游标会得到 `400 INVALID_CURSOR`，重新请求第一页即可恢复。

### 6.3 迁移草案回滚

- `WB-R2-0008_rollback.sql`、`WB-R2-0009_rollback.sql` 仅删除新增表/类型；均未执行。`WB-R1-0007_rollback.sql` 为上一轮待审草案。

## 7. 后续容量风险（已记录）

同步导出仍在内存中拼装完整 `ExportBundle`（含原件 base64）并由前端整体 `JSON.stringify`，数据库分批不限制最终响应体大小。在正式导入真实档案前应限制同步导出体积，并改为可追踪的后台导出任务分批写文件、生成清单与授权下载（依赖 WB-R2 的 `ops.job`/`ops.outbox`，见 ADR-019/020）。

## 8. 已获批准与待办

1. ~~隔离库复跑集成测试~~：已获 Owner 批准并运行，9 文件 / 75 项通过（修复 `isTimelineCursor` 守卫后，含 P08）。
2. ~~提交本轮改动~~：已获 Owner 批准（提交见 Git 记录；未推送，除非另行指示）。
3. ~~重建镜像并在浏览器复验~~：已获 Owner 批准，重建后 `lifeos-local` 运行 WB-R1.1 镜像，由 Owner 打开 `http://127.0.0.1:8080` 复验。
4. 待审阅：`WB-R2_DESIGN_DRAFT.md`、`WB-R2-0008/0009` 迁移草案与 ADR-018/019/020；批准后进入 WB-R2 正式设计与实现。
