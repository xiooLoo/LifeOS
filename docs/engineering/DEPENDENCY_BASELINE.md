# LifeOS 依赖基线（2026-12-21）

本表是初始化候选基线，不代表依赖已经安装或完成兼容测试。依赖安装前应生成 lockfile，并记录实际解析版本。

| 组件 | 候选版本 | 说明 |
|---|---:|---|
| Node.js | 26.13.0 LTS | Active LTS；Nest 12 CLI 支持 Node 26 |
| pnpm | 12.30.1 | 固定 packageManager，避免不同机器使用不同 pnpm 主版本 |
| NestJS | 12.7.3 | API 基础框架 |
| Vue | 3.5.48 | 采用稳定版；3.6 仍为 RC，不提前采用 |
| Vue Router | 5.7.6 | Vue 3.5 兼容线 |
| Pinia | 4.1.1 | Vue 状态管理 |
| Vite | 8.4.x | 当前受支持稳定分支 |
| @vitejs/plugin-vue | 6.1.2 | 已提供 Vite 8 支持 |
| TypeScript | 6.0.3 | Vue SFC 工具链兼容基线 |
| vue-tsc | 3.4.3 | Vue SFC 类型检查 |
| Vitest | 5.2.x | 与当前 Vite 8 生态配套 |
| Drizzle ORM | 0.45.4 | 使用稳定版，不采用 1.0 RC |
| Drizzle Kit | 0.31.11 | Migration 生成工具；SQL migration 仍需人工审阅 |
| Prettier | 3.10.3 | 格式化 |

## 重要兼容性说明

- TypeScript 7.1.2 已发布，但 Vue SFC 类型检查、Volar 相关工具链仍依赖 TypeScript 6 的 JavaScript API；首版统一使用 TypeScript 6.0.3。后续确认 Vue Language Tools 支持 TS7 后再通过 ADR 升级。
- PostgreSQL 18.x 继续作为第三阶段批准的首版基线。虽然 PostgreSQL 19 已发布，但 NAS 镜像、扩展、恢复工具和 CPU 架构尚未现场验证；不得仅因“最新”而升级。
- pgvector 不纳入首批依赖；需要向量检索时再验证 PostgreSQL 18 对应扩展版本。
- `pnpm-workspace.yaml` 使用兼容范围，首次依赖安装时必须生成并提交 `pnpm-lock.yaml`，之后使用 frozen lockfile。
- 不使用 `latest`、RC、nightly 或浮动 Docker tag。

## 官方核对入口

- Node.js 发布周期：https://github.com/nodejs/Release
- NestJS 版本兼容：https://docs.nestjs.com/faq/versions
- PostgreSQL 版本策略：https://www.postgresql.org/support/versioning/
- Vite 支持版本：https://vite.dev/releases
- Vue 发布周期：https://vuejs.org/about/releases
- Vue Language Tools / vue-tsc：https://www.npmjs.com/package/vue-tsc
- TypeScript 6 与 7 迁移说明：https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/
- Drizzle 稳定版与 RC：https://www.drizzleorm.com/
- pnpm 发布：https://github.com/pnpm/pnpm/releases
