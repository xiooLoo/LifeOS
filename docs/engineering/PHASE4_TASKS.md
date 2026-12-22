# 第四阶段任务队列

**更新于：** 2026-12-22

| ID | 任务 | 状态 | 说明 |
|---|---|---|---|
| P4-01 | Monorepo 工程骨架 | 已完成 | apps（web/api/worker）与共享 packages 目录、根配置、蓝图文档已落盘 |
| P4-02 | NAS、Git、Node.js 开发环境 | 已完成 | NAS NFS 唯一源码，Git `dev` 分支，Node 26.15.1 与 pnpm 12.30.1 可用 |
| P4-03 | 依赖版本修正、锁文件生成、本地依赖安装 | 已完成 | 版本固定到 catalog，`pnpm-lock.yaml` 生成，依赖仅安装于 Mac runtime |
| P4-03-FINAL | 工程基础设施收尾与 DevBridge 自动化 | 已完成 | 11 工作空间类型检查通过；Vitest 4 文件 29 测试通过；DevBridge 六命令验证；文档同步；未 Build/部署/迁移/提交 |
| P4-04 | 身份与 workspace 数据库内核 | Gate D 已接受（Owner 以“继续 P4-05”视为验收） | Gate A/B 已批准；Gate C 已执行：PostgreSQL 18.7 本机实例、M1/M2 迁移成功、`iam-repository.ts`、集成测试 17/17 通过；报告见 `P4-04_GATE_D_REPORT.md` |
| P4-05 | 身份凭据、会话与认证 API 内核 | Gate D 已接受（Owner 以“继续 P4-06”视为验收） | 按方案 A 自主推进；`P4-05-M1/M2` 迁移执行成功；Argon2id 凭据（Node 内置）、会话与 CSRF、登录/登出/me/workspaces API；报告见 `P4-05_GATE_D_REPORT.md` |
| P4-06 | 内容 schema、数据访问与 POSIX 存储 | 已完成（待 Owner 启动验证） | `0005_core_schema.sql`（entry/document/document_version/audit_log）与 `0006_core_rls.sql` 已执行；`core-repository.ts`；`PosixStorageAdapter`（stage/promote/stat/open/remove、MIME 嗅探、大小与 SHA-256 校验）；集成测试 C01–C04 与 4 项存储单元测试通过 |
| P4-07 | 业务 API 与认证守卫 | 已完成（待 Owner 启动验证） | `SessionGuard`（Cookie 认证 + CSRF + workspace 选择）；13 个内容端点（dashboard/entries/search/documents/audit/export，另有 4 个认证端点）；幂等创建与乐观锁；集成测试 K01–K04 通过 |
| P4-08 | Web 前端接入真实 API | 已完成（待 Owner 启动验证） | 登录页 + 应用外壳 + 生命首页/收件箱/时间轴/全局搜索/资料库/我的；Vite `/api` 代理；vue-tsc 通过；经 Vite 模块编译检查与真实 HTTP 冒烟验证 |
| P4-09 | 一键本地启动、演示数据与验证 | 已完成（待 Owner 启动验证） | `scripts/dev/start-local.sh`（同步→PG→迁移判定→bootstrap→seed→API+Web）；`scripts/seed-demo.ts`（5 条合成记录 + 1 份合成文档）；`pnpm start:local`；真实首次启动与端到端 HTTP 冒烟通过 |
| P4-10 | 生产构建与 Docker 本地部署 | 已完成并部署至 `local-dev`（待 Owner 浏览器验证） | `scripts/docker/{build,up,down}.sh` + `container-init.ts` + `init-db.sh`；`infrastructure/compose/`（Compose + 3 个按 digest 固定的 Dockerfile + nginx.conf）；镜像 `lifeos-api:local` / `lifeos-web:local` / `lifeos-db-init:local`；端到端冒烟 27 项、重启幂等与持久化、重置基线通过；服务栈运行于 `127.0.0.1:8080`；报告见 `P4-10_BUILD_DOCKER_DEPLOY.md` |
| WB-R1 | REVIEW-P4-01 整改（隔离测试、游标分页、一致快照导出、统一权限、幂等/时间精度、readiness、古风水墨 UI、ADR 草案） | 代码与测试完成，待 Owner 审阅（未 build/部署/迁移/提交） | 集成测试隔离守卫（唯一 `lifeos_test_*` 库 + 标记，缺失即中止）；游标分页与时间轴按事件时间；导出 JSONL/Markdown/CSV/元数据+完整性清单（`POST` 确认）；`canAccess`/`canAccessWorkspace` 全链路接入（默认拒绝、DENY 优先、撤销/过期）；幂等键作用域、乱序响应防护、INSTANT/INTERVAL 保留；退出失败不宣称撤销；ready 探测 DB/存储；迁移草案（文档同空间组合外键+预检+回滚，未执行）；ADR-018/019/020 草案；前端古风水墨重做；单元 11 文件/76、集成 9 文件/72 通过；报告见 `WB-R1_REVIEW_REMEDIATION.md` |
| WB-R1.1 | REVIEW-P4-02 复验整改（导出逐对象 READ+EXPORT、保留卷回滚文档、时间轴固定时区/排序/分组、时间原文保留、迟到导出拦截） | 已完成并提交、重建镜像部署至 `local-dev`（待 Owner 浏览器复验） | P0-A/B、P1-A/B/C 已修复；首跑集成发现 `isTimelineCursor` 旧字段判定已修正；单元 12 文件/96、集成 9 文件/75 通过（含 P08）；WB-R2 设计与 0008/0009 迁移草案（未执行，不计为实现）；报告见 `WB-R1.1_REVIEW_REMEDIATION.md` |
## P4-03-FINAL 实际交付摘要

- 恢复 `packages/storage`（StoragePort 契约 + 逻辑 key 校验）与 `packages/ui`（敏感等级元数据 + `SensitivityBadge.vue`），解决此前只识别 9 个工作空间的问题。
- 为全部 11 个工作空间建立继承 `tsconfig.base.json` 的 `tsconfig.json`（`noEmit: true`），根 `pnpm typecheck` 覆盖工作空间与测试配置。
- 建立根 `vitest.config.ts`，`passWithNoTests: false`；新增 4 个单元测试文件覆盖时间精度、权限默认拒绝与 AI 敏感数据访问控制、存储 key 校验、UI 敏感等级元数据。
- 实现 `scripts/devbridge/devbridge.sh`：`doctor/sync/install/check/test/status`，包含 `.nvmrc` 与 `packageManager` 自动校验、NFS 挂载保护、项目标记、目标目录保护、`mkdir` 并发锁、单向 rsync 与敏感文件隔离。
- 更新文档：`README.md`、`AGENTS.md`、`DEVBRIDGE.md`、`LOCAL_DEV_ON_NFS.md`、`DEPENDENCY_BASELINE.md`、`PROJECT_STATUS.md`、`TEST_STRATEGY.md`、本文件。
- 证据：`pnpm typecheck` 通过；`vitest run` 4 files / 29 tests 通过；`devbridge.sh install` 在 runtime 以 frozen lockfile 通过；无 Build、部署、数据库迁移、Docker 与 Git 提交。

## 约束

任何任务不得自动升级为 Build、部署、数据库迁移、Docker/NAS 服务修改或 Git commit/push。P4-04 与 P4-05 均已通过 Owner 授权与迁移审阅流程（见各自 `*_AUTHORIZATION.md`）；P4-06 至 P4-09 由 Owner 在 2026-12-22 明确授权“按方案 A 走，剩余开发计划由 Agent 决定，不再逐项确认，全部完成后由 Owner 启动验证”（见 `P4-06_AUTHORIZATION.md`）。P4-10（Build、Docker 镜像构建与 `local-dev` Compose 部署）由 Owner 在 2026-12-22 指令“把 Build、部署、Docker 也一起做了”明确授权；`nas-prod` 部署、NAS 服务修改、Git commit/push 仍需 Owner 另行批准。环境边界保持：数据库仅为本机一次性 PostgreSQL 实例与本地 Docker 容器（`db` 不出内部网络）；未修改 NAS 服务、未连接非本机数据库。

## P4-04 授权与审批

- 授权范围、环境边界、四道闸门（Gate A 任务授权 / Gate B 迁移与设计审阅 / Gate C 执行窗口 / Gate D 验收）见 `docs/engineering/P4-04_AUTHORIZATION.md`。
- Gate B 审阅包见 `docs/engineering/P4-04_GATE_B_REVIEW.md`（已批准并执行）。
- 当前状态：Gate A/B 已批准；Gate C 完成并已实证：本机 PostgreSQL 18.7、`lifeos_p404_dev`（`127.0.0.1:55432`）、M1/M2 迁移成功、集成测试 17/17 通过、单元测试 29/29 通过、类型检查通过。Gate D 报告已提交（`docs/engineering/P4-04_GATE_D_REPORT.md`），Owner 通过“继续 P4-05”视为接受（`P4-04_AUTHORIZATION.md` v1.4）；P4-05 期间未发现需回退 P4-04 的问题。

## P4-04 实际交付摘要

- 新增 `P4-04-M1`（IAM schema、约束、索引、`updated_at` 触发器）与 `P4-04-M2`（RLS 策略、上下文函数、`lifeos_app` 最小权限）并在一次性本机库执行成功；迁移 SQL 校验和与 Gate B 批准时一致。
- 新增 `packages/database/src/iam-repository.ts`（principal/workspace/membership/grant/session 最小数据访问）与 `pg.d.ts`（无新增依赖）；新增 `tests/integration/iam.test.ts`（T01–T12，17 项）与 `vitest.integration.config.ts`。
- 抽离并验证：默认拒绝、跨 workspace 隔离、成员撤销即时生效、Agent 只读边界、列级权限、会话仅存 token 哈希、约束与删除保护。
- 未实现：Owner 凭据表（Argon2id，Q3 延后）、bootstrap/seed、API/Worker/前端接入。

## P4-05 授权与审批

- 授权范围、方案 A 环境边界与四道闸门见 `docs/engineering/P4-05_AUTHORIZATION.md`（已批准，v0.2）。
- 审阅包与设计见 `docs/engineering/P4-05_GATE_B_REVIEW.md`（M1/M2 SQL 校验和、凭据表设计、SECURITY DEFINER 函数、API 契约与测试计划）。
- 当前状态：Gate A/B 已批准；Gate C 已执行；Gate D 报告已提交（`docs/engineering/P4-05_GATE_D_REPORT.md`），待 Owner 确认。未 Build/部署/Docker/Git 提交。

## P4-05 实际交付摘要

- 新增 `P4-05-M1`（`iam.credential` 表、OWNER-only 触发器、登录名小写唯一索引、RLS 无策略）与 `P4-05-M2`（5 个 `SECURITY DEFINER` 认证函数，`lifeos_app` 仅可执行 4 个只读函数，`bootstrap_owner` 仅 `lifeos_migrator`），并在一次性本机库执行成功；校验和与 Gate B 审阅一致。
- 新增 `packages/database/src/credential.ts`（Node 26 内置 Argon2id 哈希/校验、PHC 解析、会话 token、CSRF 派生、恒定时间比较，无新增依赖）、`auth-repository.ts`，并在 `iam-repository.ts` 修复 JS 毫秒时间与 PG 微秒 `created_at` 的约束冲突（`greatest`）。
- 新增 `apps/api` 认证内核：`AuthModule`/`AuthService`/`AuthController`（`login`、`logout`、`me`、`workspaces`）、`api-response.ts` 统一响应与错误信封、会话 Cookie、单进程登录限流、env 配置；新增 `scripts/bootstrap-owner.mjs` CLI（口令经环境变量，不落盘不回显）。
- 测试：新增 `credential`、`cookie`、`login-rate-limiter` 单元测试（10+5+4）与 `auth.test.ts`（数据库函数 11）、`auth-api.test.ts`（HTTP 14）集成测试；单元 7 文件 / 48 测试、集成 3 文件 / 42 测试通过。
- 未实现（均记录在 Gate D 报告限制项）：口令修改/重置、MFA、会话轮换、分布式限流、审计落库；未修改任何 NAS 服务、未连接非本机数据库。

## P4-06 ~ P4-09 授权与执行

- Owner 指令（2026-12-22）：“继续 P4-06，按方案 A 走，剩余开发计划也由你决定，不要再跟我确定了，所有任务都开发完成后，我只需要启动项目验证最终效果即可。”授权范围与边界见 `docs/engineering/P4-06_AUTHORIZATION.md`。
- 自主规划并连续执行 4 个任务：P4-06（内容 schema + 数据访问 + POSIX 存储）、P4-07（业务 API + 认证守卫）、P4-08（Web 接入真实 API）、P4-09（一键启动 + 演示数据 + 文档与全量验证）。
- 交付报告见 `docs/engineering/P4-06_TO_P4-09_DELIVERY.md`。

## P4-06 ~ P4-09 实际交付摘要

- **数据库**：新增并执行 `packages/database/migrations/0005_core_schema.sql`（`core` schema：`entry`、`document`、`document_version`、`audit_log`，CHECK/唯一/触发器索引）与 `0006_core_rls.sql`（4 表 RLS、`lifeos_app` 最小权限、列级 UPDATE、审计 append-only）；`packages/database/src/core-repository.ts` 提供 entry/document/audit 数据访问（幂等键、乐观锁、软删除、时间精度列映射）。
- **存储**：`packages/storage/src/posix-adapter.ts` 实现 `PosixStorageAdapter`（暂存/提升原子 link/校验/流式读取/删除、MIME 内容嗅探、默认 10 MiB 上限、SHA-256 与大小二次校验）。
- **API**：`apps/api/src/core/*` 实现 `SessionGuard`（Cookie 会话 + CSRF + `x-lifeos-workspace-id` 校验）与 13 个内容端点：dashboard、entries（列表/创建/详情/编辑/归档/删除）、search、documents（列表/上传/下载）、audit、export；统一错误映射（400/401/403/404/409/429）；`POST` 端点带 CSRF 校验，创建支持 `Idempotency-Key`，编辑/归档/删除强制 `version` 乐观锁。
- **Web**：`apps/web/src/*` 重写为真实 API 接入：登录页、应用外壳（空间切换、快速记录、搜索）、生命首页、统一收件箱、生命时间轴、全局搜索、资料库上传/下载、我的（导出/退出/审计）；`api.ts` 统一 `ApiError` 与会话头；Vite 代理 `/api` → `127.0.0.1:3100`。
- **本地启动与演示数据**：`scripts/dev/start-local.sh` 一条命令完成同步→确保本机 PG 运行→按需执行 0005/0006→首次 bootstrap Owner（默认 `owner` / `lifeos-local-demo-2026`，可由 `LIFEOS_OWNER_PASSWORD` 覆盖）→空库时写入 5 条合成记录与 1 份合成文档→启动 API（3100）与 Web（5173）；根 `package.json` 新增 `start:local`。
- **测试**：单元 8 文件 / 52 测试、集成 5 文件 / 50 测试全部通过；`devbridge.sh check` 通过；真实首次启动 + 经 Vite 代理的端到端 HTTP 冒烟（登录、仪表盘、创建幂等、CSRF 拒绝、编辑、归档、搜索、文档下载、导出、审计、登出）全部通过；集成测试在每个用例后清空一次性库，避免残留夹具影响本地首次启动。
- **限制**：文档仅单版本上传（无新版本/删除接口）；AI 能力关闭（无模型网关接入）；搜索为标题/正文/文件名的子串匹配；未 Build、未部署、未 Docker、未修改 NAS 服务、未 Git commit/push（上述 Build/Docker 限制已由 P4-10 授权解除，仅限 `local-dev`）。

## P4-10 授权与实际交付摘要

- **授权**：Owner 指令（2026-12-22）“把 Build、部署、Docker 也一起做了”；范围为本机生产构建、Docker 镜像构建与 Docker Desktop 的 `local-dev` Compose 部署；`nas-prod` 不在本次范围。
- **构建**：`scripts/docker/build.sh`（从 NAS 调用时先同步到 runtime）使用既有 esbuild 0.28.2 打包 `apps/api/src/main.ts` → `api/dist/main.cjs` 与 `scripts/docker/container-init.ts` → `api/dist/container-init.cjs`（CJS，避免 `pg` 动态 require 内置模块失败）；`vite build` 生成 `apps/web/dist` 并复制为 `web/site`；DB 初始化镜像直接携带 `init-db.sh` 与 `migrations/0001–0006`。产物目录 `$HOME/.cache/lifeos/docker-build/`。
- **镜像**：`lifeos-api:local`、`lifeos-web:local`、`lifeos-db-init:local`；基础镜像按 tag+digest 固定（`node:26.15.1-bookworm-slim`、`nginxinc/nginx-unprivileged:1.29-alpine`、`postgres:18.7`）；无新增 npm 依赖、`pnpm-lock.yaml` 未变。
- **Compose**：`infrastructure/compose/docker-compose.yml`（项目名 `lifeos-local`）编排 `db`（PostgreSQL 18.7，卷 `lifeos_pgdata:/var/lib/postgresql`，内部网络 `db`）、`db-init`（幂等创建/更新 `lifeos_app` 并执行未应用的迁移）、`api-init`（幂等 bootstrap Owner，`LIFEOS_SEED_DEMO` 非 `false` 且空间为空时写入演示数据）、`api`（Fastify，3100 仅内网）、`web`（nginx 非 root，8080，仅发布 `127.0.0.1:${LIFEOS_WEB_PORT:-8080}`）；`api`/`web`/`db-init` 均 `read_only` + `tmpfs /tmp` + `cap_drop: ALL` + `no-new-privileges`；nginx 统一设置 CSP 等安全响应头与 `/api` 反向代理。
- **脚本与凭据**：新增 `scripts/docker/{build,up,down}.sh`、`init-db.sh`、`container-init.ts`；新增 `scripts/seed-demo-core.ts` 并让 `scripts/seed-demo.ts` 复用；根 `package.json` 增加 `build`、`docker:up`、`docker:down`；Docker 凭据由 `up.sh` 首次生成于 `$HOME/.cache/lifeos/docker.env`（随机 DB 口令，`chmod 600`，不入库）。
- **缺陷修复**：base64 校验正则由嵌套量词改为线性正则并对超限长度预检（原 6 MiB 上传触发 V8 栈溢出返回 500 现返回 400，K04 增加回归断言）；`main.ts` 改为顶层调用 `bootstrap().catch(...)`；PostgreSQL 18 数据卷路径；macOS bash 3.2 `${VAR}` 边界。
- **验证**：`devbridge.sh check` 通过；单元 8 文件 / 52、集成 5 文件 / 50 通过；Docker 部署端到端冒烟 27 项全部通过；`down`→`up` 重启后数据持久且初始化幂等（already exists / already has data）；`down --reset`→`up` 恢复干净演示基线（bootstrap + seed 5 条记录 / 1 份文档，dashboard 2/3/1）；三容器 healthy。报告见 `docs/engineering/P4-10_BUILD_DOCKER_DEPLOY.md`。
- **限制**：未部署 `nas-prod`；无 TLS/HTTPS；单实例；无备份恢复与监控；镜像构建依赖本机 runtime 的 `node_modules` 与本机 Docker 守护进程；未 Git commit/push。

## WB-R1 审查整改（REVIEW-P4-01）

- **依据**：`LifeOS-Review-1e3ca9e.md` 第五节 WB-R1；交付报告 `WB-R1_REVIEW_REMEDIATION.md`；任务列表 #25–#30。
- **改动范围**：测试隔离守卫与 lint；`apps/api` 权限策略全链路、稳定游标、一致快照导出与清单、幂等/时间校验、动态 readiness；`packages/database` `grant.actions::text[]` 修复与 keyset 查询；`packages/contracts` 分页/导出类型；`apps/web` 古风水墨 UI 重做与新行为逻辑；新增 6 个测试文件与迁移/ADR 草案。
- **验证**：`pnpm typecheck`（11 工作空间 + core tsc）通过；`pnpm lint` 通过；`pnpm test` 单元 11 文件 / 76；`bash scripts/test/run-integration.sh` 集成 9 文件 / 72（隔离库，结束 drop）。
- **未执行**：build、Docker 重建/部署、浏览器 E2E/视觉验证、迁移草案执行、演示库操作、Git commit/push。
- **待 Owner 决策**：提交；预检与迁移审阅；重建镜像并在浏览器验证；ADR-018/019/020 确认。
