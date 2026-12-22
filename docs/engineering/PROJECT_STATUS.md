# 项目状态

**更新日期：** 2026-12-22
**分支：** `dev`
**版本：** `0.1.0`（P4-03-FINAL 工程基础设施 + P4-04 IAM 数据库内核 + P4-05 认证内核 + P4-06~P4-09 内容内核/业务 API/Web/本地启动 + P4-10 生产构建/Docker 本地部署）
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
- **Gate D 状态（P4-06 ~ P4-09）：** 交付报告已提交（`P4-06_TO_P4-09_DELIVERY.md`），待 Owner 启动验证确认。
- **Gate D 状态（P4-10）：** 交付报告已提交（`P4-10_BUILD_DOCKER_DEPLOY.md`），本地 Docker 服务栈已运行，待 Owner 打开 `http://127.0.0.1:8080` 验证。

## 2. 工作空间清单（11 个）

| 工作空间 | 名称 | 现状 | 类型检查 |
|---|---|---|---|
| `apps/web` | `@lifeos/web` | Vue 3 + Pinia + vue-router；真实 API 接入（登录、首页、收件箱、时间轴、搜索、资料库、我的） | 通过（vue-tsc） |
| `apps/api` | `@lifeos/api` | NestJS 模块化单体：健康检查 + 认证模块 + 内容模块（`core/*`：配置、守卫、校验、映射、服务、控制器） | 通过（tsc） |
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
| `tests/integration/iam.test.ts` | T01–T12：IAM 对象、RLS、隔离、权限边界、约束、会话边界、触发器 | 通过（17/17） |
| `tests/integration/auth.test.ts` | A01–A06：凭据表与认证函数、bootstrap 原子性、应用角色拒绝、默认/列表 workspace | 通过（11/11） |
| `tests/integration/auth-api.test.ts` | H01–H10：认证 HTTP 端点、限流、会话生命周期、CSRF 登出、健康检查 | 通过（14/14） |
| `tests/integration/core.test.ts` | C01–C04：core 对象与权限、无上下文拒绝与跨空间隔离、无 DELETE/审计 append-only、entry 幂等/乐观锁/归档/软删除与 document/audit 数据访问 | 通过（4/4） |
| `tests/integration/core-api.test.ts` | K01–K04：认证与 CSRF、幂等创建、时间映射、编辑/归档/删除与 409、审计、非法载荷 400、跨空间隔离 403、文档上传/下载/搜索/导出、超限上传（5 MiB+1）返回 400 `INVALID_REQUEST` | 通过（4/4） |

执行结果：单元 8 文件 / 52 测试通过；集成 5 文件 / 50 测试通过；合计 102 测试通过（Vitest 5.1.2，Node 26.15.1，PostgreSQL 18.7）。`passWithNoTests` 为 `false`。集成测试每个用例后清空一次性库（`iam.*` 与 `core.*`），运行结束后不留夹具。Docker 部署另经人工端到端冒烟脚本验证（27 项，见 `P4-10_BUILD_DOCKER_DEPLOY.md`），不属于 Vitest 自动化测试。

## 5. 尚未实现 / 待开发事项

- 文档仅支持单版本上传（`current_version=1`）；新版本追加、文档删除/改名、下载流式分块尚未实现；
- 导出为记录与文档元数据 JSON，不含二进制附件打包/归档下载；
- 搜索为标题/正文/文件名子串匹配，未引入全文索引或向量检索；
- 口令修改/重置、MFA、会话轮换、审计写入独立存储与分布式限流尚未实现（见 `P4-05_GATE_D_REPORT.md`）；
- Worker 任务队列/Outbox 尚未实现；
- ModelGateway 供应商实现与 AI 外传策略/审批流程尚未实现（当前 Web 标注“AI 已关闭”）；
- 端到端浏览器自动化测试、恢复类测试尚未建立（当前以集成测试 + 真实 HTTP 冒烟 + Docker 部署人工冒烟脚本验证）；
- 旧 `apps/web/src/archive.ts` 仍保留但不再被路由页面引用；
- `packages/database/drizzle.config.ts` 需要 `DATABASE_URL`，未运行任何 Drizzle 命令；
- Docker 部署目前仅覆盖 `local-dev`（本机）：`nas-prod` 部署与 `nas-prod` 层配置（HTTPS/TLS 终止、反向代理、外部化凭据管理、资源限额）需 Owner 另行批准；
- 容器镜像构建依赖本机 runtime 的 `node_modules`（`esbuild`、`vite`）与 `docker build`，尚无 CI 多阶段构建与镜像签名/扫描；无自动备份恢复、监控告警与集中日志；
- 工作树改动尚未提交，等待 Owner 审阅与提交决策。

## 6. 当前运行状态与后续

**当前运行状态（Docker 本地部署，P4-10）：** Compose 项目 `lifeos-local` 保持运行，`http://127.0.0.1:8080` 提供 Web 与 `/api` 反向代理；`lifeos-local-web`、`lifeos-local-api`、`lifeos-local-db` 三个容器 healthy；`lifeos-local-db-init` 与 `lifeos-local-api-init` 已执行完成（exit 0）。数据库为干净演示基线：Owner `owner` / `lifeos-local-demo-2026`，工作空间“个人空间”，5 条合成记录（2 条收件箱、3 条时间轴）与 1 份合成文档。启动/停止/重置命令：`pnpm docker:up`、`pnpm docker:down`、`pnpm docker:down -- --reset`（详见 `README.md` 与 `infrastructure/compose/README.md`）。

本机一次性 PostgreSQL 18.7 实例 `lifeos_p404_dev` 位于 `127.0.0.1:55432`，供单元/集成测试与 `pnpm start:local` 非 Docker 模式使用（与 Docker 部署的数据库相互独立）。

`nas-prod` 部署、HTTPS/TLS、CI 构建与发布、备份恢复、监控告警尚未实施，需 Owner 另行批准。启动与浏览器验证步骤见 `P4-10_BUILD_DOCKER_DEPLOY.md`、`P4-06_TO_P4-09_DELIVERY.md` 与 `README.md`。Git 提交由 Owner 审阅后执行。
