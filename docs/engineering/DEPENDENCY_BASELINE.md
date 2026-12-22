# LifeOS 依赖基线（更新于 2026-12-22）

本表记录当前 `pnpm-lock.yaml` 实际锁定并通过本地安装的版本。依赖仅安装在 Mac 本地 runtime（`$HOME/.cache/lifeos/runtime`）；NAS 源码只保存 `package.json`、`pnpm-workspace.yaml` 与 `pnpm-lock.yaml`。升级依赖需在独立任务中审阅并更新锁文件，不在日常同步中自动浮动。

| 组件 | 实际版本 | 说明 |
|---|---:|---|
| Node.js | 26.15.1 | `.nvmrc` 精确版本；Active LTS 线 |
| pnpm | 12.30.1 | `packageManager` 精确版本；`nodeLinker: hoisted` + `packageImportMethod: copy` 规避 NFS 符号链接问题 |
| NestJS | 12.7.4 | `@nestjs/common` / `@nestjs/core` / `@nestjs/platform-fastify` |
| NestJS CLI | 12.0.15 | API 开发 CLI |
| Vue | 3.5.48 | 前端框架 |
| Vue Router | 5.7.6 | 路由 |
| Pinia | 4.1.1 | 状态管理 |
| Vite | 8.4.5 | Web 开发/构建工具（P4-10 起执行 `vite build` 生产构建） |
| @vitejs/plugin-vue | 6.1.2 | Vite 8 支持 |
| TypeScript | 6.0.3 | 全工作空间 strict 基线 |
| vue-tsc | 3.4.4 | Web 与 UI 包 SFC 类型检查 |
| Vitest | 5.1.2 | 统一单元测试运行器 |
| Drizzle ORM | 0.45.4 | Database schema/查询类型层；P4-04 的迁移以手写 SQL 为源，未运行 drizzle-kit |
| Drizzle Kit | 0.31.11 | Migration 工具；未运行 |
| pg | 8.23.1 | PostgreSQL 驱动；P4-04 起用于 IAM repository 与集成测试（无新增依赖）；P4-05 起同时被 `apps/api` 声明（catalog 既有版本）并用于 bootstrap CLI；P4-06 起用于 `core` repository 与 `scripts/seed-demo.ts` |
| tsx | 4.23.16 | 本地开发运行 API（`apps/api` 的 `start:dev`/`start:local` 与 `scripts/dev/start-local.sh` 通过 `node_modules/.bin/tsx` 调用；运行时需在 `apps/api` 目录内以读取其 `experimentalDecorators` 配置） |
| PostgreSQL | 18.7 | 本机开发实例（Homebrew `postgresql@18`，`127.0.0.1:55432`，一次性库 `lifeos_p404_dev`）；Docker 部署使用 `postgres:18.7` 固定 digest 镜像；不进入仓库 |
| esbuild | 0.28.2 | 既有传递依赖（Vite / Vitest / tsx）；P4-10 起由 `scripts/docker/build.sh` 直接调用以打包 API 与 `container-init` |
| Docker Desktop / Engine / Compose | 29.5.2 / compose v2 | 本机 Docker Desktop（上下文 `desktop-linux`）；P4-10 用于镜像构建与 `local-dev` Compose 部署 |
| 容器基础镜像（按 tag+digest 固定） | `node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214` | `Dockerfile.api` / `Dockerfile.db-init` 构建与运行基础；`Dockerfile.api` 运行用户 `node` |
| 容器基础镜像（按 tag+digest 固定） | `nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6` | `Dockerfile.web` 基础；非 root（UID 101）nginx，监听 8080 |
| 容器基础镜像（按 tag+digest 固定） | `postgres:18.7@sha256:5bf055c7e002b432aea71501b03b09c53097f68e4456a87529efb48637fae579` | `db` 服务与 `Dockerfile.db-init` 基础；数据卷挂载 `/var/lib/postgresql` |
| Prettier | 3.10.3 | 格式化 |

## 实际安装与许可

- 根 `pnpm install --frozen-lockfile` 已在 Mac 本地 runtime 通过；锁文件包含 11 个工作空间（`apps/*` 3 个 + `packages/*` 8 个）。
- pnpm 12 默认拦截依赖生命周期脚本；`pnpm-workspace.yaml` 通过 `allowBuilds` 仅批准 `esbuild: true`（Vite / Vitest / tsx 必需）。未使用 `--dangerously-allow-all-builds`。
- 安装时 pnpm 提示 `vue-router` 的 skills 待审批属于提示信息，不阻塞安装与测试；不得因此放宽全局审批策略。
- pnpm store 固定在本机 `$HOME/.cache/lifeos/pnpm-store`，不进入源码仓库。

## 重要兼容性说明

- TypeScript 6.0.3 与 Vue SFC 工具链（vue-tsc / Volar）兼容；升级 TypeScript 7 前需验证 Vue Language Tools 支持情况并走 ADR。
- PostgreSQL 18.x 为 V0.1 基线；P4-04 已在本机安装 18.7 并在一次性开发库验证 IAM 迁移与 RLS，未连接 NAS 或生产数据库，未执行部署。
- P4-04 未新增任何 npm 依赖；`pg` 类型通过仓库内最小声明 `packages/database/src/pg.d.ts` 补齐，未引入 `@types/pg`。
- P4-05 同样未新增任何 npm 依赖：密码哈希使用 Node.js 26 内置 `node:crypto` 的 Argon2id（`argon2` / `argon2Sync`），会话 token 使用 `randomBytes`，CSRF 使用 `createHmac`，未引入 `argon2`、`bcrypt` 等第三方包。`apps/api` 仅新增工作空间依赖 `@lifeos/contracts`、`@lifeos/database` 与 catalog 已锁定的 `pg 8.23.1`。
- P4-06 ~ P4-09 未新增任何外部 npm 依赖或工作空间：`apps/api` 在 `pnpm-lock.yaml` 中增加工作空间链接 `@lifeos/domain`、`@lifeos/storage`（`link:` 本地包）；`packages/storage/tsconfig.json` 增加 `"types": ["node"]` 以使用 `node:fs`/`Buffer`。MIME 嗅探为手写字节特征匹配，未引入 `mime`/`file-type` 等包。
- P4-06 新增的两个迁移（`0005_core_schema.sql`、`0006_core_rls.sql`）为纯 SQL，不涉及依赖版本变化。
- P4-10 未新增任何 npm 依赖、未修改 `pnpm-lock.yaml`：API 打包复用 runtime 既有 `esbuild 0.28.2`（Vite/Vitest/tsx 的传递依赖、已批准构建脚本），Web 构建复用 `vite 8.4.5`；Compose 与 Dockerfile 基础镜像均按 tag+digest 固定（见上表）。Docker Desktop 29.5.2 为本机既有安装，未安装新系统组件。`pnpm-lock.yaml` 仍为未跟踪文件，需随本次改动一并提交。
- Drizzle 在任何阶段均未运行（`schema` 为类型层，迁移以手写 SQL 为源）。
- pgvector 未引入；需要向量检索时再验证 PostgreSQL 18 对应扩展版本。
- `pnpm-lock.yaml` 目前在 Git 中为未跟踪文件（`??`），需随本次改动一起审阅并提交；后续必须纳入版本控制。
- 依赖升级需更新锁文件（仅锁文件更新应在 NAS 源码执行，见 `DEVBRIDGE.md`），并在 runtime 重新执行 `install` 与 `check`/`test`。

## 官方核对入口

- Node.js 发布周期：https://github.com/nodejs/Release
- NestJS 版本兼容：https://docs.nestjs.com/faq/versions
- PostgreSQL 版本策略：https://www.postgresql.org/support/versioning/
- Vite 支持版本：https://vite.dev/releases
- Vue 发布周期：https://vuejs.org/about/releases
- Vue Language Tools / vue-tsc：https://www.npmjs.com/package/vue-tsc
- Drizzle 稳定版与 RC：https://www.drizzleorm.com/
- pnpm 发布：https://github.com/pnpm/pnpm/releases
