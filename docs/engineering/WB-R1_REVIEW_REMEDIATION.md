# WB-R1 审查整改交付报告

**日期：** 2026-12-22
**依据：** `LifeOS-Review-1e3ca9e.md`（REVIEW-P4-01，dev @ 1e3ca9e）第五节 WB-R1
**源码位置：** NAS `LifeOS_App`（唯一规范源码）；检查与测试在 Mac DevBridge runtime 执行
**状态：** 代码与测试完成，待 Owner 审阅；未 build、未部署、未迁移、未 Git commit/push

## 1. 完成结论

WB-R1 五项任务均已落实并通过类型检查、lint、单元测试与隔离库集成测试，另有前端古风水墨风格重做。唯一未完成的是真实浏览器视觉/E2E 回归（按约束未构建、未启动新镜像，见第 5 节）。

| WB-R1 项 | 状态 | 主要证据 |
|---|---|---|
| 1 测试隔离守卫与 lint | 完成 | 新建 `scripts/test/run-integration.mjs`（每次唯一库 + guard 行 + 必须 localhost:55432）、`tests/integration/helpers/test-db-guard.ts`、`tests/unit/test-db-guard.test.ts`（6）；lint 与 core tsc 全通过 |
| 2 稳定游标、时间轴分页、一致快照导出 | 完成 | `apps/api/src/core/cursor.ts`、`export-format.ts`；L01–L03、E01–E04；`0/100/101/200/201/500/501/1001` 条同时间戳无漏无重 |
| 3 统一权限策略接入 | 完成 | `core.service.ts` 全链路 `withAuthz`/`canAccess`/`canAccessWorkspace`；`permissions-api.test.ts` P01–P06；文档组合外键草案与只读预检 |
| 4 幂等/乱序/时间精度/退出/readiness | 完成 | `apps/web/src/behavior.ts`、`almanac.ts`、`stores/auth.ts`；`frontend-behavior.test.ts`（14）、`auth-store.test.ts`（4）、`idempotency-time.test.ts` R01–R06、`health.test.ts` H01–H03 |
| 5 文档、ADR 草案 | 完成 | 本报告、`docs/engineering/adr/WB-R1_ADR-018/019/020.*.md`、状态文档更新 |
| UI 古风水墨重做 | 完成（未浏览器验证） | `tokens.css`、`app.css`（2148 行）、`almanac.ts`、7 个视图与 2 个组件重写 |

整改期间另外发现并修复两处原实现缺陷：

1. `packages/database/src/iam-repository.ts` 的 `GRANT_COLUMNS` 直接取 `iam.action[]`，pg 对自定义枚举数组返回字符串 `'{READ}'` 而非数组，导致存在 grant 时所有权限查询抛 `TypeError`（500）。已改为 `actions::text[] AS actions`，`iam.test.ts` T07 增补 `expect(grant.actions).toEqual(['READ'])`。
2. 非 Owner 主体（有 DOCUMENT READ grant）下载文档时，`audit_log` 的 RLS `WITH CHECK` 仅允许 Owner 写入（`0006_core_rls.sql`），`appendAudit` 抛 42501 变为 500。`CoreService.downloadDocument` 现捕获 SQLSTATE 42501 转为 403 `FORBIDDEN`（fail-closed：不写审计即拒绝访问）。

## 2. 变更清单

### 2.1 新增文件

| 文件 | 内容 |
|---|---|
| `scripts/test/run-integration.mjs` | 集成测试运行器：创建 `lifeos_test_<ts>_<rand>` 专用库、应用 0001–0006、写入 `public.lifeos_test_guard` 标记、spawn Vitest、结束后 drop（`LIFEOS_TEST_KEEP_DB=1` 保留）；强制目标为 `localhost:55432` |
| `scripts/test/run-integration.sh` | 从 `$HOME/.cache/lifeos/pg-p404.credentials` 载入 `LIFEOS_TEST_MIGRATOR_URL`/`LIFEOS_TEST_APP_URL`（不打印），先 `devbridge.sh sync` 再在 runtime 调用运行器 |
| `tests/integration/helpers/test-db-guard.ts` | `getTestDatabaseGuard`、`assertIsolatedTestDatabase`、`resetTestDatabase`、`UnsafeTestDatabaseError`；缺少专用库标记时在任何写入前中止 |
| `tests/unit/test-db-guard.test.ts` | 6 项：前缀/标记/角色校验、模拟指向演示库零写入、无标记拒绝、guard 查询规则 |
| `apps/api/src/core/cursor.ts` | 不透明 base64url 游标：`encodeUpdatedCursor`/`parseUpdatedCursor`（entries/documents）、`encodeTimelineCursor`/`parseTimelineCursor`、`encodeSearchCursor`/`parseSearchCursor`；微秒精度戳与 UUID 校验 |
| `apps/api/src/core/export-format.ts` | 纯函数导出格式：JSONL、Markdown、CSV、元数据 JSON、文件清单、SHA-256 摘要、`verifyManifestDigest` |
| `apps/web/src/behavior.ts` | 前端行为纯函数：`createRequestGate`（请求序号 + 空间校验）、`createIdempotencyScope`（同意图复用/载荷变化换键/结算后换键）、`entryDateForInput`/`entryDateToPayload`/`buildEntryEditPayload`、`needsSensitivityConfirm`、`decideLogoutFailure` |
| `apps/web/src/almanac.ts` | 农历月别称、二十四节气候、十二句古诗与出处、`chineseNumber`/`chineseOrdinal`/`chineseDate` |
| `tests/integration/permissions-api.test.ts` | P01–P06 权限策略接口级验证 |
| `tests/integration/pagination-export.test.ts` | L01–L03 分页/搜索游标，E01–E04 导出边界 |
| `tests/integration/idempotency-time.test.ts` | R01–R06 幂等键、删除重放、空间隔离、时间精度、非法载荷 |
| `tests/integration/health.test.ts` | H01–H03 live/ready 与故障注入 |
| `tests/unit/frontend-behavior.test.ts` | 14 项前端行为测试 |
| `tests/unit/auth-store.test.ts` | 4 项 auth store 退出结果/失败保留测试 |
| `docs/engineering/migrations/WB-R1-0007_precheck.sql` | 只读预检：跨空间 `document_version` 计数与样本 |
| `docs/engineering/migrations/WB-R1-0007_document_workspace_fk.draft.sql` | 组合外键草案（`(workspace_id, document_id)` → `core.document(workspace_id, id)`） |
| `docs/engineering/migrations/WB-R1-0007_rollback.sql` | 回滚草案（恢复单列外键） |
| `docs/engineering/migrations/README.md` | 草案说明与审阅要点 |
| `docs/engineering/adr/WB-R1_ADR-018-*.md` 等 3 份 | ADR 草案（见第 8 节） |
| 本文件 | 整改交付报告 |

### 2.2 修改文件（主要）

| 文件 | 变更 |
|---|---|
| `packages/database/src/iam-repository.ts` | `GRANT_COLUMNS` `actions` → `actions::text[] AS actions` |
| `packages/database/src/core-repository.ts` | 微秒排序戳 `SORT_STAMP`、keyset 分页 `listEntriesPage`/`listDocumentsPage`、时间轴游标 SQL（`COALESCE(start_date,'-infinity') DESC, updated_at DESC, id DESC`）、授权计数 `countEntriesMatching`/`countDocumentsMatching`、`patchEntry` 支持 |
| `packages/contracts/src/index.ts` | `PagedResult<T>`、`SearchResult` 分页字段、游标类型、导出清单类型、审计动作补充 |
| `packages/permissions/src/index.ts` | 补齐 `canAccessWorkspace`、默认拒绝、DENY 优先、用途/敏感上限/撤销/过期语义 |
| `apps/api/src/core/core.service.ts` | 接入 `withAuthz`/`loadAuthz`（读取 principal/workspace/membership/session/grant 构造上下文）、全部读写/计数/搜索/下载/审计/导出先授权；游标分页；一致快照（REPEATABLE READ）导出与原件校验；幂等键语义修复；导出审计；非 Owner 下载审计 RLS fail-closed |
| `apps/api/src/core/validation.ts` | 结构化时间（INSTANT/INTERVAL/YEAR/MONTH/DAY/UNKNOWN）解析与校验、分页参数、导出确认体 |
| `apps/api/src/core/core.controller.ts` | entries/documents/search 返回分页结果与游标；`POST /export` 需 `{confirmed:true}`；错误码映射（`INVALID_CURSOR`/`IDEMPOTENCY_CONFLICT`/`EXPORT_FAILED` 等） |
| `apps/api/src/core/auth.controller.ts` 等 | 清理未使用参数/声明以通过严格 lint |
| `apps/api/src/health/*`、`app.module.ts` | 动态 `HealthModule.register`：ready 实际检查 DB 与 storage |
| `apps/api/src/app.module.ts` | 传入 storage 到 HealthModule |
| `apps/api/package.json` | 增加 `"@lifeos/permissions": "workspace:*"` |
| `pnpm-lock.yaml` | 在 `apps/api` importer 追加 `@lifeos/permissions` 链接（无新外部依赖；已由 `pnpm install --frozen-lockfile` 验证） |
| `package.json` | 增加 `test:integration` 脚本指向 `scripts/test/run-integration.sh` |
| `packages/domain/src/time.ts`、`packages/storage/src/index.ts` | Prettier 格式化并补充导出，不改变语义 |
| `apps/web/src/api.ts` | 分页参数与结果类型、`exportWorkspace` 改 `POST` 带确认、幂等 key 透传 |
| `apps/web/src/format.ts` | 修正只知年份/未知时间格式化，去掉导致 INSTANT/INTERVAL 空串的映射 |
| `apps/web/src/stores/auth.ts` | `logout()` 返回 `{ok,message}`；仅 401 判定会话失效；网络/5xx 不清会话、不宣称已撤销；切空间更新 CSRF/空间头并返回成功标志 |
| `apps/web/src/styles/tokens.css`、`app.css`、`index.html` | 古风水墨设计系统重写 |
| `apps/web/src/components/AppShell.vue`、`QuickCaptureDialog.vue` | 三卷导航、卷轴侧栏、空间切换清理状态与请求序号校验、幂等作用域、日期/诗词页脚 |
| `apps/web/src/views/HomeView.vue` 等 7 个视图 | 水墨视觉重做；收件箱/时间轴/搜索/资料库游标加载更多；编辑保留结构化时间；敏感降级确认；我的页导出确认（元数据/含原件）与退出失败提示 |
| `tests/integration/{auth,auth-api,core,core-api,iam}.test.ts`、`tests/unit/posix-storage.test.ts` | 接入隔离库守卫、修复 lint/类型检查、追加断言 |

差异统计（`git diff --stat`）：受跟踪文件 37 个变更，`4331 insertions(+), 1484 deletions(-)`；另有上述未跟踪新文件。

## 3. 整改要点摘要

1. **隔离测试**：集成测试每次运行创建唯一 `lifeos_test_*` 库并由运行器写入 `lifeos_test_guard`；`resetTestDatabase` 在没有该标记时抛 `UnsafeTestDatabaseError`，不执行任何 DELETE。单元测试通过模拟连接证明误指向演示库时零写入。原 `run-integration.sh` 直接对 `lifeos_p404_dev` 清表的问题已消除。
2. **分页与导出**：列表（收件箱/资料）、时间轴（`ARCHIVED` 按事件时间 `start_date` 排序）、搜索（记录/资料两流独立游标）均提供稳定 keyset 游标与前端“加载更多”。时间戳使用微秒字符串避免相同时间排序抖动。导出在 REPEATABLE READ 快照内分批（200/批）遍历全部授权对象，生成 JSONL/Markdown/CSV/元数据 JSON 与 `manifest`（含数量、SHA-256 与完整性标志），任一分批或原件校验失败即中止并返回 `500 EXPORT_FAILED`，不返回成功文件。`includeOriginals` 为 true 时逐件校验存储字节大小与 SHA-256。
3. **统一权限**：`canAccess`/`canAccessWorkspace` 已贯穿条目列表/详情/创建/更新/归档/删除、资料列表/上传/下载、搜索、仪表盘计数、审计、导出。每次请求加载最新 grant/membership/session 状态，撤销与过期即时生效；DENY 优先；敏感上限不足拒绝；分页前先过滤（不可见行不占位、不泄漏总数）。未接入主体默认拒绝。
4. **幂等与时间精度**：`createIdempotencyScope` 使同载荷重试复用同一键、载荷变化换新键、成功结算后换键；后端同键不同载荷返回 409，删除后重放不复活；时间精度 `INSTANT`/`INTERVAL` 经表单往返不丢失、仅改标题保留原值。请求序号 + 空间 ID 双重校验避免乱序旧响应覆盖与跨空间串读；切空间清空视图状态。退出失败区分 401（本地会话失效）与其他错误（保留会话、提示未确认撤销）。readiness 实际探测 DB 与存储，失败返回 503。

## 4. 测试原始统计（2026-12-22，本次实跑）

```text
pnpm typecheck
  pnpm -r typecheck：11 个工作空间全部 Done
  tsc --noEmit -p tsconfig.core.json：退出码 0

pnpm lint
  tsc --noEmit --noUnusedLocals --noUnusedParameters -p tsconfig.core.json：通过
  prettier --check ...：All matched files use Prettier code style!（退出码 0）

pnpm test（vitest run）
  Test Files  11 passed (11)
  Tests       76 passed (76)
  文件：login-rate-limiter 4、permissions 13、test-db-guard 6、storage 4、time 10、
        frontend-behavior 14、auth-store 4、cookie 5、ui-sensitivity 2、
        posix-storage 4、credential 10

bash scripts/test/run-integration.sh（隔离库 lifeos_test_<ts>_<rand>，结束后已 drop）
  Test Files  9 passed (9)
  Tests       72 passed (72)
  文件：health 3、permissions-api 6、pagination-export 7（L01–L03、E01–E04）、
        idempotency-time 6、iam 17、auth 11、auth-api 14、core 4、core-api 4
```

合计自动化测试 148 项通过（单元 76 + 集成 72），无跳过、无 todo。`passWithNoTests: false`。集成测试未接触 `lifeos_p404_dev` 与 Docker 卷。

## 5. 未运行项

| 项目 | 原因/说明 |
|---|---|
| 生产构建（`esbuild`/`vite build`）与 Docker 镜像重建 | 本轮任务明确“不构建、不部署”；`lifeos-local` 三容器仍运行 P4-10 旧镜像，不含本轮 API/Web 变更 |
| 浏览器视觉/交互/E2E 回归 | 未启动新服务，古风水墨 UI 仅经 `vue-tsc`、lint 与静态结构检查；需 Owner 批准重建或本地开发启动后在浏览器查看 |
| 迁移草案执行（预检/迁移/回滚） | 仅提交草案，未对演示库或任何数据库执行 |
| 演示库与既有数据操作 | 未连接 `lifeos_p404_dev` 做清理或迁移 |
| 新版本/备份恢复/AI/Worker 测试 | 超出 WB-R1 范围，属后续轮次 |
| Git commit/push | 按 AGENTS.md 由 Owner 审阅后提交 |

## 6. 数据、API 与权限影响

- **数据**：无 schema 变更落地、无已有数据修改。迁移草案仅存放在 `docs/engineering/migrations/`，不会自动执行。
- **API 变更（对客户端有影响的向后不兼容点）**：
  - `GET /api/v1/entries`、`/documents`、`/search` 返回 `PagedResult`（`{ items, total, nextCursor }`）；搜索返回 `SearchResult`（`{ query, entries, documents, nextCursor, totals:{entries,documents} }`，记录与资料共用同一条游标）。旧客户端只取 `items` 仍可用；`limit` 仍默认 20、上限 100（audit 默认 50/上限 200）。
  - `POST /api/v1/export`（原为 `GET`）要求 body `{ confirmed: true, includeOriginals?: boolean }`；返回 `ExportBundle`（`manifest` + `entries` + `documents` + `formats`）。GET 导出不再提供。
  - 错误码新增/明确：`INVALID_CURSOR`（400）、`IDEMPOTENCY_CONFLICT`（409）、`EXPORT_FAILED`（500）、`INVALID_DOCUMENT`（400）、`FORBIDDEN`（403，权限或审计 RLS 拒绝）。
  - `POST /entries` 幂等：同 key 不同载荷 409；同 key 已成功重放返回首次 200 结果；删除后同 key 重放 409。
  - 健康检查 `GET /health/ready` 增加 DB/存储探测，异常时 503 `not_ready`；`/health/live` 语义不变。
- **权限**：业务路径按 `canAccess` 统一判定；Owner 对其空间拥有全部动作；Agent/其他主体默认拒绝，仅有显式 ALLOW 且未撤销、未过期、匹配资源类型/ID/动作/用途且敏感上限足够时只读放行；非 Owner 导出仍拒绝（策略仅允许 Owner 执行导出）；非 Owner 下载在无法记录审计时 fail-closed 返回 403。

## 7. 风险与回滚方案

- **风险**：
  1. 前端已按新 API 改造，但 Docker 旧镜像仍为旧 Web/API 组合（旧前端调用 `GET /export` 会 404/405）；在重建镜像前不要以旧 Web 访问新 API 或反向混用。
  2. `GRANT_COLUMNS` 修正改变了权限查询结果类型，影响所有 grant 读取路径；已由单元/集成测试覆盖。
  3. 导出接口改为 POST 且需确认，属破坏性 API 变更；如存在外部脚本调用需同步修改。
  4. 组合外键草案含 `ACCESS EXCLUSIVE` 锁（执行窗口需评估）并在存在跨空间行时中止；正式实施前必须跑只读预检。
  5. `pnpm-lock.yaml` 为手工追加的 workspace 链接条目，虽已由 `pnpm install --frozen-lockfile` 验证，但需 Owner 审阅后提交。
- **回滚**：
  - 代码：`git status`/`git diff` 审阅后按文件还原（新文件直接移除）；本轮未改数据库与部署，无需数据回滚。
  - 迁移草案：从未执行，无需回滚；若未来执行后需回退，按 `WB-R1-0007_rollback.sql`（恢复单列外键并删除组合唯一约束）。
  - Docker 正常回退（保留数据卷，**不得使用 `--reset`/`--volumes`**）：
    1. `scripts/docker/down.sh` 的 `--reset` 分支会移除 Compose 命名卷（PostgreSQL 数据与文件库），**严禁作为版本回退步骤**；该命令只用于明确要丢弃演示数据的独立“销毁并重建演示基线”流程，且须单独取得 Owner 授权并先确认无需要保留的数据。
    2. 正常回退保持 `lifeos_pgdata` 等卷不动，只把 `api` 与 `web` 成对回退到上一版镜像（旧镜像的 Web/API 必须成对，不可混用），`db-init` 无需回退（迁移只增不减时旧版应能读取现有 schema）。
    3. 回退前先核查：现有数据库 schema 与旧版代码的兼容性（新增列/表/枚举是否被旧版忽略）、当前数据是否已有可恢复备份（备份必须包含数据库与原件存储，并在独立空白目标上验证可恢复）。
    4. 若旧版无法兼容当前 schema，不得直接回退镜像；应先按已批准的迁移回滚脚本评估或从备份恢复到独立目标，再切换流量。
    5. 回退后验证健康检查 `/api/v1/health/ready`、登录、列表与既有数据计数，确认卷与数据未丢失。

## 8. 待 Owner 决策

1. 是否批准将本轮源码提交（未自动 commit/push）；建议分两次提交：隔离/权限/API、前端与文档。
2. 是否批准执行 `WB-R1-0007_precheck.sql` 只读预检并评审组合外键草案；预检通过后再决定正式迁移编号与执行窗口。
3. 是否批准重建三镜像并重启 `lifeos-local` 以在浏览器验证古风水墨 UI 与新 API；或批准在本地开发 runtime 启动 `start:local` 做浏览器验收。
4. ADR 草案（ADR-018/019/020）需审阅确认后转为正式 ADR 并进入下一轮 WB-R2（数据模型与后台任务）。
5. `nas-prod` 部署、HTTPS、备份恢复、CI 等仍待另行授权，未在本轮范围内。

## 9. 相关文档

- ADR 草案：`docs/engineering/adr/WB-R1_ADR-018_entry_to_entity_event_source_revision.md`、`WB-R1_ADR-019_openapi_alignment.md`、`WB-R1_ADR-020_job_outbox_worker.md`
- 迁移草案说明：`docs/engineering/migrations/README.md`
- 状态更新：`docs/engineering/PROJECT_STATUS.md`、`PHASE4_TASKS.md`、`TEST_STRATEGY.md`
