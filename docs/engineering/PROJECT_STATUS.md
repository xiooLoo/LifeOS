# 项目状态

**更新日期：** 2026-12-22
**分支：** `dev`
**版本：** `0.1.0`（P4-03-FINAL 工程基础设施 + P4-04 IAM 数据库内核 + P4-05 认证内核 + P4-06~P4-09 内容内核/业务 API/Web/本地启动 + P4-10 生产构建/Docker 本地部署 + WB-R1 审查整改/游标分页/统一权限/古风水墨 UI 重做，代码与测试完成待审阅，未重建镜像）
**唯一规范源码：** 极空间 NAS 挂载目录 `.../LifeOS系统/LifeOS_App`
**Mac 运行镜像：** `$HOME/.cache/lifeos/runtime`

## 1. 阶段结论

- **P4-03-FINAL** 工程基础设施已完成：11 个工作空间齐全，全部有继承 `tsconfig.base.json` 的 `noEmit` 类型检查；DevBridge 六命令验证通过；工作树未提交。
- **P4-04** 身份与 workspace 数据库内核已完成：本机 PostgreSQL 18.7 一次性实例 `lifeos_p404_dev`（`127.0.0.1:55432`），`P4-04-M1/M2` 迁移、`iam-repository.ts`、集成测试 17 项；Gate D 已接受（`P4-04_GATE_D_REPORT.md`）。
- **P4-05** 身份凭据、会话与认证 API 内核已完成：`P4-05-M1/M2` 迁移、Node 内置 Argon2id 凭据、会话与 CSRF、`POST /auth/login`、`POST /auth/logout`、`GET /me`、`GET /workspaces`、`scripts/bootstrap-owner.mjs`；Gate D 已接受（Owner 以“继续 P4-06”视为验收，`P4-05_GATE_D_REPORT.md`）。
- **P4-06 ~ P4-09** 按 Owner 授权“方案 A + 剩余计划由 Agent 决定”连续完成（`P4-06_AUTHORIZATION.md`、`P4-06_TO_P4-09_DELIVERY.md`）：
  - **P4-06 内容内核**：`0005_core_schema.sql`（`core` schema：`entry`、`document`、`document_version`、`audit_log`）与 `0006_core_rls.sql`（RLS、最小权限、列级 UPDATE、append-only 审计）已在本机一次性库执行；新增 `packages/database/src/core-repository.ts`（幂等键、乐观锁、软删除、时间精度列映射）；新增 `packages/storage/src/posix-adapter.ts`（`PosixStorageAdapter`：暂存/提升/校验/流式读取/删除、MIME 内容嗅探、SHA-256 复验、10 MiB 上限）。
  - **P4-07 业务 API**：`SessionGuard`（Cookie 会话 + CSRF + `x-lifeos-workspace-id` 校验）；13 个内容端点（dashboard、entries 列表/创建/详情/编辑/归档/删除、search、documents 列表/上传/下载、audit、export）；统一错误映射；创建幂等、编辑/归档/删除强制 `version` 乐观锁。
  - **P4-08 Web 前端**：重写为真实 API 接入：登录页、应用外壳（空间切换、快速记录、搜索）、生命首页、统一收件箱、生命时间轴、全局搜索、资料库、我的（导出/退出/审计）；Vite 代理 `/api` → `127.0.0.1:3100`。
  - **P4-09 本地启动**：`scripts/dev/start-local.sh` 一条命令完成同步→确保本机 PG→按需执行 0005/0006→首次 bootstrap Owner→空库写入合成演示数据（5 条记录 + 1 份文档）→启动 API（3100）与 Web（5173）；根 `package.json` 新增 `start:local`。
  - 验证：`devbridge.sh check` 通过；单元 8 文件 / 52 测试、集成 5 文件 / 50 测试通过；冷启动（PostgreSQL 停止、空库、空存储、无本地凭据）与真实 HTTP 冒烟（经 Vite 代理）通过；集成测试每个用例后清空一次性库。
- **P4-10 生产构建与 Docker 本地部署**（Owner 指令“把 Build、部署、Docker 也一起做了”）：
  - 构建：esbuild 0.28.2 打包 API 为单文件 CJS `main.cjs`（3,216,047 bytes，SHA-256 `aef73260…39a78213`）与 `container-init.cjs`（218,611 bytes）；`vite build` 生成 Web 静态产物（`index-DkMoP_5C.js` 145,698 bytes、`index-_JVSlbnj.css` 22,078 bytes）；产物位于 `$HOME/.cache/lifeos/docker-build/`，不进入源码仓库。
  - 镜像：`lifeos-api:local`（380 MB）、`lifeos-web:local`（81.8 MB）、`lifeos-db-init:local`（695 MB）；基础镜像按 tag+digest 固定：`node:26.15.1-bookworm-slim@sha256:91800df0…`、`nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56a…`、`postgres:18.7@sha256:5bf055c7…`。
  - Compose（`infrastructure/compose/docker-compose.yml`，项目名 `lifeos-local`）：`db`（PostgreSQL 18.7，卷 `lifeos_pgdata:/var/lib/postgresql`，内部网络 `db`）→ `db-init`（幂等迁移 0001–0006 与 `lifeos_app` 角色）→ `api-init`（bootstrap Owner + 演示数据，幂等）→ `api`（Fastify 3100，仅内网）→ `web`（nginx 非 root 8080，仅发布 `127.0.0.1:8080`）；`api/web/db-init` 均为 `read_only` + `tmpfs /tmp` + `cap_drop: ALL` + `no-new-privileges`；CSP 等安全响应头由 nginx 统一设置。
  - 脚本：`scripts/docker/build.sh`、`up.sh`、`down.sh`（`down.sh --reset` 删除卷与网络）、`init-db.sh`、`container-init.ts`；根 `package.json` 新增 `build`、`docker:up`、`docker:down`；Docker 凭据自动生成于 `$HOME/.cache/lifeos/docker.env`（mode 600，不入库）。
  - 验证：Docker 部署端到端冒烟 27 项全部通过（静态页/CSP/缓存头/SPA 回退/健康检查/登录 Cookie/CSRF/幂等创建/乐观锁编辑/归档/搜索/上传/下载/超限 400/导出/审计/登出）；`down` 后 `up` 重启验证数据持久化与初始化幂等；`down --reset` 后 `up` 恢复干净演示基线；三个容器 healthy，`lifeos-local-web` 监听 `127.0.0.1:8080`。
  - 修复：PostgreSQL 18 镜像数据卷挂载路径（`/var/lib/postgresql`）；`container-init` 改打包为 CJS 解决 `pg` 动态 require 内置模块失败；文档上传 base64 校验正则由嵌套量词改为线性正则并增加长度预检（修复 6 MiB 超限上传触发栈溢出返回 500 的问题，集成测试 K04 增加回归断言）；macOS bash 3.2 全角字符紧邻变量名导致的 `unbound variable`。
  - 未部署 `nas-prod`；未执行 Git commit/push；未修改 NAS 服务或其他容器。
- **WB-R1 审查整改（REVIEW-P4-01，`WB-R1_REVIEW_REMEDIATION.md`）**：
  - 测试隔离：新增 `scripts/test/run-integration.{sh,mjs}` 与 `tests/integration/helpers/test-db-guard.ts`（每次唯一 `lifeos_test_*` 库 + `lifeos_test_guard` 标记，缺失标记在任何写入前中止）；修复 lint 与严格类型检查。
  - 分页与导出：`apps/api/src/core/cursor.ts` 稳定游标（记录/资料/时间轴/搜索双流），时间轴按事件时间 `start_date` 排序分页；`export-format.ts` 在 REPEATABLE READ 快照上分批全量导出 JSONL/Markdown/CSV/元数据 JSON + 完整性清单（`manifest`、SHA-256），失败返回 500 `EXPORT_FAILED` 且不返回成功文件；`POST /export` 需 `{confirmed:true}`。
  - 统一权限：`@lifeos/permissions` 的 `canAccess`/`canAccessWorkspace` 接入条目、资料、搜索、统计、审计、下载与导出（对象/动作/用途/敏感上限/DENY 优先/撤销/过期，默认拒绝）；修复 `iam.action[]` 枚举数组读取（`actions::text[]`）；非 Owner 下载审计遇 RLS 42501 时 fail-closed 返回 403。迁移草案（`docs/engineering/migrations/`）：文档同空间组合外键、只读预检、回滚，均未执行。
  - 幂等与前端行为：`apps/web/src/behavior.ts` 幂等作用域、请求序号 + 空间校验、时间精度往返、敏感降级确认、退出失败不宣称会话已撤销；readiness 实测 DB 与存储（失败 503）；`docs/engineering/adr/` 提交 ADR-018/019/020 草案。
  - UI：古风水墨风格全面重做（宣纸/墨/朱砂/青黛、印章、远山、节气诗词、三卷导航），7 个视图与 2 个组件重写；未在真实浏览器验证，未重建 Docker 镜像。
  - 验证：`pnpm typecheck`（11 工作空间 + core tsc）通过；`pnpm lint` 通过；单元 11 文件 / 76 测试通过；集成 9 文件 / 72 测试通过（隔离库，结束即 drop）。
- **WB-R1.1 复验整改（REVIEW-P4-02，`WB-R1.1_REVIEW_REMEDIATION.md`，基线 `5973a25`，已获 Owner 批准提交，未推送）**：
  - P0-A：`exportWorkspace` 对每个 INBOX/EVENT/DOCUMENT 对象同时校验 READ 与 EXPORT（用途分别 `core.content.read`/`core.export`），任一拒绝即排除出数据、格式、清单、计数与原件读取；新增 P07 集成用例（运行通过）与 3 项权限单测。
  - P0-B：修正 `WB-R1_REVIEW_REMEDIATION.md` 回滚说明，禁止以 `--reset`/`--volumes` 回退；区分保留卷正常回退与销毁演示数据流程。
  - P1-A：固定展示时区 `Asia/Shanghai`；仓储时间轴排序键（INSTANT 本地时刻/日期与区间起始日/未知 NULLS LAST）、游标与前端分组/显示统一；修正 `isTimelineCursor` 旧字段判定；新增 6 项单测与 L04 集成用例（运行通过）。
  - P1-B：前端时间编辑三态（未触碰/修改/清空），仅改标题保留完整 `LifeEventTime` 与 `rawText`（六种精度）；新增 6 项单测。
  - P1-C：导出绑定会话/空间/请求序号（`createExportGate`），切空间、退出、离页失效并拦截迟到下载与提示；新增 3 项单测。
  - WB-R2 设计与迁移草案已提交（`WB-R2_DESIGN_DRAFT.md`、`WB-R2-0008/0009` 草案，未执行，不计为实现）。
  - 验证：`pnpm typecheck`（11 工作空间 + core tsc）通过；`pnpm lint` 通过；单元 12 文件 / 96 测试通过；Owner 批准隔离库窗口后集成测试 9 文件 / 75 测试通过（含 P08 导出冲突/过期/撤销边界）（首跑发现 `isTimelineCursor` 仍判旧字段 `startDate` 致时间轴游标误编码，已修正为 `sortAt` 后全通过；隔离库结束即 drop）。
  - 里程碑：已获 Owner 批准提交本轮改动、重建三镜像并重启 `lifeos-local` 供浏览器复验。未迁移。
- **WB-R2A 设计交付（未实施、未迁移，`WB-R2A_DELIVERY.md`）**：
  - 数据映射/字典/异常清单/回填校验：`WB-R2A_DATA_MAPPING.md`；
  - ADR-018（实体内核映射）、ADR-019（OpenAPI v1.1）、ADR-020（Job/Outbox/Worker）均为 PROPOSED；
  - OpenAPI 3.1 契约草案 `docs/openapi/openapi-v1.1.yaml`（15 路径 / 20 schema，内部引用解析通过）；
  - 迁移预检 `WB-R2-0008_precheck.sql`、内核/RLS 草案 `WB-R2-0008_*`、Job/Outbox/RLS 草案 `WB-R2-0009_*`、回滚脚本与 README 更新；均未执行；
  - 未新增/修改业务代码，未建库/迁移/构建/部署；待 Owner/GPT 评审后进入 WB-R2B 隔离实施。
- **Gate D 状态（P4-06 ~ P4-09）：** 交付报告已提交（`P4-06_TO_P4-09_DELIVERY.md`），待 Owner 启动验证确认。
- **Gate D 状态（P4-10）：** 交付报告已提交（`P4-10_BUILD_DOCKER_DEPLOY.md`），本地 Docker 服务栈已运行，待 Owner 打开 `http://127.0.0.1:8080` 验证。
- **WB-R1 状态：** 整改报告与 ADR 草案已提交（`WB-R1_REVIEW_REMEDIATION.md`、`docs/engineering/adr/`），待 Owner 审阅；未 build、未部署、未迁移、未 Git commit/push。Docker `lifeos-local` 当前仍运行 P4-10 镜像（不含 WB-R1 新 API/新 UI）。

## 2. 工作空间清单（11 个）

| 工作空间 | 名称 | 现状 | 类型检查 |
|---|---|---|---|
| `apps/web` | `@lifeos/web` | Vue 3 + Pinia + vue-router；真实 API 接入；古风水墨 UI 重做（宣纸/墨/朱砂、印章、远山、节气诗词、三卷导航）；游标“加载更多”、导出确认、重试幂等、乱序响应防护 | 通过（vue-tsc） |
| `apps/api` | `@lifeos/api` | NestJS 模块化单体：健康检查（live/ready 实测 DB 与存储）+ 认证模块 + 内容模块（统一权限策略、游标分页、一致快照导出与清单、幂等/乐观锁） | 通过（tsc） |
| `apps/worker` | `@lifeos/worker` | Worker 进程壳，无任务处理器 | 通过（tsc） |
| `packages/contracts` | `@lifeos/contracts` | 共享 API/领域契约（`LifeEventTime`、敏感等级、`EntrySummary`、`DocumentSummary`、`AuditEvent`、`DashboardSummary`、`SearchResult`、`ExportBundle` 等） | 通过 |
| `packages/domain` | `@lifeos/domain` | 时间精度领域规则 `calendarTime` 与类型 | 通过 |
| `packages/database` | `@lifeos/database` | IAM（6 表）与 `core`（4 表）手写 SQL 迁移 0001–0006；`iam-repository.ts`、`auth-repository.ts`、`credential.ts`、`core-repository.ts` | 通过 |
| `packages/permissions` | `@lifeos/permissions` | 默认拒绝的 `canAccess` 授权策略 | 通过 |
| `packages/storage` | `@lifeos/storage` | `StoragePort` 契约、逻辑 key 校验与 `PosixStorageAdapter` 实现（含 MIME 嗅探） | 通过 |
| `packages/model-gateway` | `@lifeos/model-gateway` | 模型网关接口与数据类型；无供应商实现（AI 关闭） | 通过 |
| `packages/connector-sdk` | `@lifeos/connector-sdk` | 只读外部连接器契约；无具体连接器 | 通过 |
| `packages/ui` | `@lifeos/ui` | 敏感等级展示元数据 `sensitivity.ts` 与 `SensitivityBadge.vue` | 通过（vue-tsc） |

## 3. 依赖与工具链实际状态

| 组件 | 实际版本 | 说明 |
|---|---|---|
| Node.js | 26.15.1 | `.nvmrc` 精确版本；存在 `~/.nvm/versions/node/v26.15.1` |
| pnpm | 12.30.1 | `packageManager` 精确版本 |
| TypeScript | 6.0.3 | 根 catalog |
| Vite | 8.4.5 | Web 开发服务器（代理 `/api`）与生产构建（`vite build`） |
| Vue | 3.5.48 | Web / UI |
| vue-tsc | 3.4.4 | Web / UI 类型检查 |
| NestJS | 12.7.4（CLI 12.0.15） | API |
| Vitest | 5.1.2 | 单元与集成测试 |
| Drizzle ORM / Kit | 0.45.4 / 0.31.11 | schema 类型层；迁移以手写 SQL 为源；未运行 drizzle-kit |
| pg | 8.23.1 | IAM/认证/内容数据访问层、bootstrap/seed CLI 与集成测试驱动（类型由仓库内 `pg.d.ts` 补齐） |
| PostgreSQL | 18.7 | 本机一次性开发实例（Homebrew `postgresql@18`，`127.0.0.1:55432`）；Docker 部署使用固定镜像 `postgres:18.7@sha256:5bf055c7…`（容器内网络） |
| esbuild | 0.28.2 | 既有传递依赖（Vite/Vitest/tsx）；P4-10 起由 `scripts/docker/build.sh` 直接调用打包 API 与 `container-init`，未新增依赖 |
| Docker Desktop / Engine / Compose | 29.5.2 / compose v2 | 本机 Docker Desktop（上下文 `desktop-linux`）；P4-10 用于构建镜像与运行 `local-dev` Compose 服务栈；基础镜像 `node:26.15.1-bookworm-slim`、`nginxinc/nginx-unprivileged:1.29-alpine`、`postgres:18.7` 均按 tag+digest 固定 |
| Prettier | 3.10.3 | 格式化配置存在 |

依赖只安装在 `$HOME/.cache/lifeos/runtime/node_modules`；`pnpm-lock.yaml` 已在 NAS 源码中更新并包含 11 个工作空间。P4-04 未修改锁文件；P4-05 仅在 `apps/api` importer 增加 `@lifeos/contracts`、`@lifeos/database` 与既有 catalog 版本 `pg 8.23.1`；P4-06 ~ P4-09 未新增外部依赖，仅在 `apps/api` importer 增加工作空间链接 `@lifeos/domain`、`@lifeos/storage`（`packages/storage/tsconfig.json` 增加 `"types": ["node"]`）。P4-10 未新增 npm 依赖、未修改 `pnpm-lock.yaml`（esbuild 0.28.2 为既有传递依赖，Dockerfile 基础镜像均按 digest 固定）。密码哈希使用 Node 26 内置 `node:crypto` 的 Argon2id。pnpm store 位于 `$HOME/.cache/lifeos/pnpm-store`；pnpm 12 构建脚本许可仅批准 `esbuild`（见 `pnpm-workspace.yaml` 的 `allowBuilds`）。

## 4. 测试状态

| 测试文件 | 覆盖内容 | 结果 |
|---|---|---|
| `tests/unit/time.test.ts` | 日期有效性、闰年、年/月/日精度区间、瞬时时间与时区 | 通过 |
| `tests/unit/permissions.test.ts` | 默认拒绝、Owner 权限、Agent 只读边界、敏感等级与用途约束 | 通过 |
| `tests/unit/storage.test.ts` | 逻辑存储 key 校验 | 通过 |
| `tests/unit/posix-storage.test.ts` | POSIX 适配器 stage/promote/stat/open(ByteRange)/remove、PNG 嗅探、空/超限/非 Buffer 拒绝、非法 key/重复提升/非法 range 拒绝 | 通过（4） |
| `tests/unit/ui-sensitivity.test.ts` | S0–S4 展示元数据完整性与 S4 提示 | 通过 |
| `tests/unit/credential.test.ts` | Argon2id PHC、哈希/校验、会话 token、CSRF 派生、恒定时间比较 | 通过 |
| `tests/unit/cookie.test.ts` | Cookie 解析与序列化属性 | 通过 |
| `tests/unit/login-rate-limiter.test.ts` | 失败计数、窗口重置、限流与 `Retry-After` | 通过 |
| `tests/unit/test-db-guard.test.ts` | 隔离库前缀/标记/角色校验、误指演示库零写入、无标记拒绝 | 通过（6） |
| `tests/unit/frontend-behavior.test.ts` | 请求序号/空间校验、幂等作用域（响应丢失重试/载荷变化/删除重放）、时间精度往返、敏感降级确认、退出失败判定、历法中文日期与节气 | 通过（14） |
| `tests/unit/auth-store.test.ts` | 退出成功/5xx 保留会话/网络错误/401 清除本地会话且不宣称服务端撤销 | 通过（4） |
| `tests/integration/iam.test.ts` | T01–T12：IAM 对象、RLS、隔离、权限边界、约束、会话边界、触发器 | 通过（17/17） |
| `tests/integration/auth.test.ts` | A01–A06：凭据表与认证函数、bootstrap 原子性、应用角色拒绝、默认/列表 workspace | 通过（11/11） |
| `tests/integration/auth-api.test.ts` | H01–H10：认证 HTTP 端点、限流、会话生命周期、CSRF 登出、健康检查 | 通过（14/14） |
| `tests/integration/core.test.ts` | C01–C04：core 对象与权限、无上下文拒绝与跨空间隔离、无 DELETE/审计 append-only、entry 幂等/乐观锁/归档/软删除与 document/audit 数据访问 | 通过（4/4） |
| `tests/integration/core-api.test.ts` | K01–K04：认证与 CSRF、幂等创建、时间映射、编辑/归档/删除与 409、审计、非法载荷 400、跨空间隔离 403、文档上传/下载/搜索/导出、超限上传（5 MiB+1）返回 400 `INVALID_REQUEST` | 通过（4/4） |
| `tests/integration/permissions-api.test.ts` | P01–P06：无 grant 默认拒绝；显式 ALLOW 对象/敏感上限；DENY 优先；用途/资源类型/动作不匹配；撤销/过期/成员撤销/会话撤销；审计与导出授权；非 Owner 下载审计 fail-closed 403 | 通过（6/6） |
| `tests/integration/pagination-export.test.ts` | L01–L03：0/100/101/200/201/500/501/1001 条与相同微秒时间戳分页无漏无重、时间轴按事件时间、搜索双流、游标类型/查询校验；E01–E04：501 条全量导出、含原件校验与篡改/缺失失败 500 不返回文件、空空间、边界数量导出 | 通过（7/7） |
| `tests/integration/idempotency-time.test.ts` | R01–R06：同键重放/不同载荷 409/删除重放不复活/空间隔离、INSTANT 与 INTERVAL 往返与仅改标题、非法时间 400 | 通过（6/6） |
| `tests/integration/health.test.ts` | H01–H03：live/ready 正常、DB 不可用 503、存储不可用/未配置 503 | 通过（3/3） |

执行结果（WB-R1 实跑，2026-12-22）：单元 11 文件 / 76 测试通过；集成 9 文件 / 72 测试通过（在 `lifeos_test_*` 隔离库执行，运行结束即 drop，未触碰 `lifeos_p404_dev` 与 Docker 卷）；合计 148 项通过（Vitest 5.1.2，Node 26.15.1，PostgreSQL 18.7）。`pnpm typecheck`（11 工作空间 + core tsc）与 `pnpm lint` 通过。`passWithNoTests` 为 `false`。Docker 部署冒烟 27 项为 P4-10 历史结果（人工脚本，非自动化），本轮未重建镜像。

## 5. 尚未实现 / 待开发事项

- 文档仅支持单版本上传（`current_version=1`）；新版本追加、文档删除/改名、下载流式分块尚未实现；
- 导出为同步 HTTP 响应（JSON 含记录、资料元数据、清单与可选原件 base64；另附 JSONL/Markdown/CSV 文本），不含归档压缩包、独立文件下载或异步导出任务；备份恢复（一致性备份、空白恢复演练）仍缺失；
- 搜索为标题/正文/文件名子串匹配，未引入全文索引或向量检索；
- 统一权限策略已接入业务读写/搜索/下载/导出/审计；`document_version` 同空间组合外键仅有待审草案（`docs/engineering/migrations/`），尚未执行；`ops` 任务/Outbox 仅有 ADR-020 草案；
- 口令修改/重置、MFA、会话轮换、审计写入独立存储与分布式限流尚未实现（见 `P4-05_GATE_D_REPORT.md`）；
- Worker 任务队列/Outbox 尚未实现；
- ModelGateway 供应商实现与 AI 外传策略/审批流程尚未实现（当前 Web 标注“AI 已关闭”）；
- 端到端浏览器自动化测试、恢复类测试尚未建立（当前以集成测试 + 真实 HTTP 冒烟 + Docker 部署人工冒烟脚本验证）；古风水墨 UI 已重建部署于 `local-dev`，仍无自动化浏览器 E2E（待 Owner 浏览器复验）；
- 旧 `apps/web/src/archive.ts` 仍保留但不再被路由页面引用；
- `apps/api` 新增 `@lifeos/permissions` 工作空间链接（`pnpm-lock.yaml` 手工追加，已由 `pnpm install --frozen-lockfile` 验证），无新增外部 npm 依赖；
- `packages/database/drizzle.config.ts` 需要 `DATABASE_URL`，未运行任何 Drizzle 命令；
- Docker 部署目前仅覆盖 `local-dev`（本机）：`nas-prod` 部署与 `nas-prod` 层配置（HTTPS/TLS 终止、反向代理、外部化凭据管理、资源限额）需 Owner 另行批准；
- 容器镜像构建依赖本机 runtime 的 `node_modules`（`esbuild`、`vite`）与 `docker build`，尚无 CI 多阶段构建与镜像签名/扫描；无自动备份恢复、监控告警与集中日志；
- WB-R1（`63c8229`、`437115d`、`5973a25`）已提交并推送至 `origin/dev`；WB-R1.1 整改已获 Owner 批准提交（见 `WB-R1.1_REVIEW_REMEDIATION.md`），未推送。

## 6. 当前运行状态与后续

**当前运行状态（Docker 本地部署；已按 Owner 批准重建为 WB-R1.1 镜像）：** Compose 项目 `lifeos-local` 保持运行，`http://127.0.0.1:8080` 提供 Web 与 `/api` 反向代理；`lifeos-local-web`、`lifeos-local-api`、`lifeos-local-db` 三个容器 healthy；`lifeos-local-db-init` 与 `lifeos-local-api-init` 已执行完成（exit 0）。数据库为干净演示基线：Owner `owner` / `lifeos-local-demo-2026`，工作空间“个人空间”，5 条合成记录（2 条收件箱、3 条时间轴）与 1 份合成文档。**WB-R1 与 WB-R1.1 已由 Owner 批准依次重建三镜像并重启 `lifeos-local`（数据卷保留、演示数据未重置）；最新镜像包含导出逐对象 READ+EXPORT、时间轴固定时区排序、时间原文保留与导出迟到拦截。** 启动/停止/重置命令：`pnpm docker:up`、`pnpm docker:down`、`pnpm docker:down -- --reset`（详见 `README.md` 与 `infrastructure/compose/README.md`）。

本机一次性 PostgreSQL 18.7 实例 `lifeos_p404_dev` 位于 `127.0.0.1:55432`，供单元/集成测试与 `pnpm start:local` 非 Docker 模式使用（与 Docker 部署的数据库相互独立）。

`nas-prod` 部署、HTTPS/TLS、CI 构建与发布、备份恢复、监控告警尚未实施，需 Owner 另行批准。启动与浏览器验证步骤见 `P4-10_BUILD_DOCKER_DEPLOY.md`、`P4-06_TO_P4-09_DELIVERY.md` 与 `README.md`。Git 提交由 Owner 审阅后执行。

## 7. WB-R1/W1 内核与任务基座代码交付（2026-12-24，未迁移运行库）

- Owner 声明 LifeOS 已运行在 NAS Docker Compose 项目 `lifeos`（本轮未连接核实；与上文「`nas-prod` 未部署」记载待对齐）；并决定暂停 NAS 资料同步，先按蓝图补齐剩余功能与模块（ADR-021 标为 PROPOSED 暂缓；路线图见 `WB-R4_BLUEPRINT_REMAINING_ROADMAP.md`）。
- 只读预检已完成（`WB-R1_W1_PRECHECK_REPORT.md`）：两份预检 SQL 在 PostgreSQL 18 合成空库通过；0007/0008/0009 草案事务内预演通过并回滚；`0009_rls` 依赖 `lifeos_worker` 角色。结论：暂不能写入 NAS 运行库（缺授权连接、运行库状态与备份确认、角色 provision、ADR 批准）。
- 仓库内 W1 实现（代码与隔离库测试，不涉及运行库）：正式迁移 `0007`–`0009`（含两份 RLS）；`init-db.sh` 与 `run-integration.mjs` 增加 `lifeos_worker`（NOLOGIN，授予 `lifeos_app`）provision；新增 `kernel-repository.ts`（幂等回填与实体查询）、`ops-repository.ts`（outbox/派发/租约/退避/DEAD/心跳/健康）、`pool.ts`；`apps/worker` 实现仅注册合成任务的 dispatcher；`apps/worker/package.json` 与 `pnpm-lock.yaml` 增加工作空间链接。
- 验证（2026-12-24 实跑）：`bash scripts/devbridge/devbridge.sh check` 通过（11 工作空间 typecheck）；`pnpm lint` 通过；`bash scripts/devbridge/devbridge.sh test` 单元 13 文件 / 102 通过；`bash scripts/test/run-integration.sh` 隔离库 10 文件 / 79 通过（含 K01–K04）。期间出现一次 NFS 短暂无响应，已确认恢复后再执行验证。
- 未执行：ADR-018/019/020 批准、运行库只读预检与备份确认、迁移写入 `lifeos` 运行库、pnpm build、Docker 构建/重启/部署、Git commit/push；规范空间路径与 OpenAPI 契约测试留待 W3。

## 8. W2 完整核心模型代码交付（2026-12-25，未迁移运行库）

- 迁移：`0010_core_extension.sql` 与 `0010_rls.sql`（`memory/vault/search` schema 及 `core.person/place/relation/tag/entity_tag`，共 13 表；组合外键、列级 UPDATE、无 DELETE），`scripts/docker/init-db.sh` 已加入两条幂等检查。
- 仓储：`packages/database/src/extension-repository.ts`（人物/地点/关系/标签、记忆与版本乐观锁、Vault blob 与文档多版本、收件箱幂等、搜索索引与敏感等级过滤）；ADR-022 记录决策。
- 验证（2026-12-25 实跑）：`devbridge.sh check` 通过；`pnpm lint` 通过；`devbridge.sh test` 单元 13 文件 / 102 通过；`run-integration.sh` 隔离库 11 文件 / 83 通过（新增 E01–E04）。
- 部署通道核查（只读）：本机 `/usr/local/bin/docker` 为失效符号链接（`/Applications/Docker.app` 不存在），`/var/run/docker.sock` 探测无响应，`docker` 不在 PATH；本机无可用 Docker 引擎。极空间 MCP 工具在本会话未注入。因此**无法在本机执行 `pnpm build`、Docker 镜像构建或 NAS Compose 部署验证**；未读取任何密钥文件或连接 NAS 其他容器。
- 未执行：运行库迁移、构建、NAS 部署与 Git commit/push。

## 9. 本地 Docker 构建部署验证与 W3 领域 API 切片（2026-12-25，已应用于本机 `lifeos-local`）

- **构建**：Owner 确认本机 Docker Desktop 已启动后，`bash scripts/docker/build.sh` 实际执行成功并产出 3 个镜像（`lifeos-api:local` 380MB、`lifeos-web:local` 81.9MB、`lifeos-db-init:local` 695MB）。修复阻塞缺陷：`scripts/docker/build.sh` 复制迁移原为 `000*.sql` 通配，漏掉 `0010`（及以后）文件导致 `db-init` 失败；改为 `[0-9][0-9][0-9][0-9]_*.sql`。构建期间 Docker 镜像源两次瞬时 `EOF`，预拉 `postgres:18.7`、`node:26.15.1-bookworm-slim`、`nginxinc/nginx-unprivileged:1.29-alpine` 后通过。
- **本地部署**：`bash scripts/docker/up.sh` 从空卷全新初始化，`db-init` 按序应用 `0001–0010`（首次）与 `0011`（增量）；`api-init` 输出 `{"bootstrapped":true,...}`、`{"seeded":true,"entries":5,"archived":3,"documents":1}`；`db/api/web` 均 healthy。本地 Compose 端到端冒烟 37 项通过（静态与安全头、登录 Cookie 标志、CSRF 拒绝、幂等创建/重放、乐观锁 409、归档、搜索、上传/下载 SHA-256 一致、超限 400、导出确认 200/未确认 400、审计、登出 401）。`down`（保留卷）→ `up` 后 13 个迁移全部 `already applied`，6 条记录与 2 份文档保留，持久化验证通过。
- **W3 切片**：新增 `0011_audit_domain_actions.sql`、`extension-repository.ts` 8 个只读查询、`CoreService`/`CoreController` 领域端点（entities/people/places/relations/tags/memories/vault documents/inbox-items）与 `extension-validation.ts`；`run-integration.sh` 应用 `0001–0011`，集成 12 文件 / 86 通过（新增 D01–D03）；单元 13 文件 / 102 通过；`pnpm lint` 通过；重建镜像并以增量迁移重启 `lifeos-local` 后，部署实例 W3 冒烟通过（20 项中 19 项首轮通过，唯一失败经复核为脚本向空体请求附 `content-type: application/json` 所致，合法请求返回 200）。
- **NAS 部署（原记录：未执行，已由 §10 更新）**：本机 Docker 与 NAS Docker 守护进程相互独立；经 NFS 只读查找 `SATA/Docker/Life` 为空目录，未找到 `lifeos` Compose 配置，极空间 MCP 工具未注入本会话；未读取密钥、未探测 NAS 其他容器。

## 10. NAS `lifeos` 项目部署落地（2026-12-25，已生效）

- Owner 安装极空间官方 Skill `zspace-nas-agent-toolkit 0.3.11` 并完成 OAuth 绑定；通过官方 CLI 导入以 `linux/amd64` 重建的三个 `lifeos-*:nas` 镜像（修正首次 arm64 导致的 `exec format error`），执行 `docker compose rebuild`（任务 `1798182175717131384`，`completed`）。
- NAS 运行库 `lifeos-nas-pgdata` 增量应用 `0007–0011`（含两份 RLS 与 `0011` 审计白名单）并完成 `lifeos_worker` 角色 provision；`db-init` 与 `api-init` 均退出码 0，演示数据未重置。
- `lifeos-db`、`lifeos-api`（含 W3 领域路由）、`lifeos-web` 三个容器均 healthy；`docker-compose.yml` 未改动，`env/*.env` 未读取。详见 `WB-R2B_W3_DOCKER_VERIFICATION.md` §9。
- 未从本机直连 `192.168.3.29:18080` 做 HTTP 冒烟（当前网络不可达）；NAS `LifeOSDeploy/import/` 下三个临时镜像 tar 因 NFS 删除权限受限未清理；Git commit/push 仍待 Owner 审阅。

## 11. V2.0 菜单信息架构与 A1/A2 落地（2026-12-25）

- 按 Owner 确认的 V2.0 五大分组 25 项菜单完成前端目录与菜单骨架（`apps/web/src/menu.ts` 单一事实来源、分组视图目录、蓝图总览页、规划模块说明页、系统设置页、三栏布局与 V2.0 色板/深浅主题）。
- 具体功能规划见 `docs/engineering/WB-R5_FEATURE_PLAN_BY_MENU.md`（A–F 六批次）；A1（首页卡片）+ A2（收件箱审核流）已实现并部署 NAS，新增迁移 `0012_inbox_review_audit.sql` 与 `POST /api/v1/inbox-items/:id/review`，本地 typecheck/lint/单元 102/集成 89 全部通过，NAS 经客户端本地代理 `127.0.0.1:10009` 只读冒烟通过。
- 下一步：A3（人生档案与事件闭环）。Git commit/push 仍待 Owner 审阅。

## 12. 已接入项目入口：见微创作 / 量研 Pro（2026-12-25）

- 左侧主导航常驻「已接入项目」分组（不受「仅显示已实现」开关影响）：`见微创作`（/jianwei）与 `量研 Pro`（/jq-quant，对应 NAS Compose 项目 `jq-quant:2.0.0`）。
- 量研接入方式与见微一致：NAS `LifeOSDeploy/docker-compose.yml` 将 `lifeos-web` 加入外部网络 `jq-quant_default`（DNS 名 `quant:8918`）；`nginx.conf` 增加同源 `/jq-quant/` 反代、子路径改写（`/style.css`、`/app.js`、`/api/`）与 iframe 头策略覆盖。仓库 `infrastructure/compose/nginx.conf` 同步保留该配置（仓库版用 `jianwei-auth.inc` 占位，NAS 版保留内联见微凭据）。
- 新增 `apps/web/src/views/present/JqQuantView.vue` 与 `/jq-quant` 路由，页面提供连接检测、地址配置与内嵌打开；jq-quant 的 `QUANT_TOKEN` 由量研页面自行输入并仅存 sessionStorage，LifeOS 不读取、不中转、不记录令牌。
- 验证：typecheck/lint 通过；`compose rebuild` 任务 `1798196742417631092` completed；经客户端代理 `127.0.0.1:10009` 冒烟：`/jq-quant` 301、`/jq-quant/` 200 且资源改写为 `/jq-quant/*`、`/jq-quant/api/health` 返回 ok、iframe 响应无 `X-Frame-Options: DENY`，`/jianwei/` 与 `/api/v1/health/live` 回归 200；`lifeos-web/api/db` 与 `jq-quant` 均 healthy。
