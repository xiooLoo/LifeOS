# 知生 · LifeOS

**工程代号：** `LifeOS_App`
**版本：** `0.1.0`
**状态：** IAM 内核、认证 API、内容内核、业务 API、Web 页面、一键本地启动与生产构建/Docker 本地部署（`local-dev`）均已完成；NAS 生产部署（`nas-prod`）未执行
**更新日期：** 2026-12-22

> 唯一规范源码位置：极空间 NAS
> `.../LifeOS系统/LifeOS_App`（NFS 挂载 `极空间.local:/极空间-个人`）

## 项目原则

- NAS 中的 `LifeOS_App` 是唯一规范源码工作区，所有源码编辑在 NAS 完成。
- Mac 只作为开发终端：`$HOME/.cache/lifeos/runtime` 是可重建运行镜像，不是第二份规范源码；只允许 NAS → Mac 单向同步。
- 依赖安装只在 Mac 本地 runtime 执行；`node_modules` 不进入 Git、不参与同步。
- 不把数据库数据卷、备份密钥、真实环境变量和个人资料纳入 Git。
- V0.1 先完成基础工程与生命数据内核；旧系统仍独立运行。
- 经 Owner 授权（P4-10）：生产构建、Docker 镜像与 `local-dev`（本机 Docker Compose）部署已执行；`nas-prod` 部署与 Git commit 仍由 Owner 另行决定。

## 快速开始（一条命令启动本地实例）

在 NAS 源码目录执行：

```bash
pnpm start:local        # 等价于 bash scripts/dev/start-local.sh
```

脚本会自动完成：同步源码到 Mac 运行镜像 → 确保本机一次性 PostgreSQL 18 实例运行（`127.0.0.1:55432`）→ 按需执行 `core` 迁移（`0005`/`0006`）→ 首次启动时创建本地 Owner（`owner` / `lifeos-local-demo-2026`，可用 `LIFEOS_OWNER_PASSWORD` 覆盖）→ 空库时写入 5 条合成记录与 1 份合成文档 → 启动 API（`http://127.0.0.1:3100`）与 Web（`http://127.0.0.1:5173`）。

启动后在浏览器打开 `http://127.0.0.1:5173`，以 `owner` / `lifeos-local-demo-2026` 登录即可验证：生命首页统计、统一收件箱（创建/编辑/归档/删除）、生命时间轴、全局搜索、资料库（上传/下载）、我的（导出 JSON、最近操作、退出登录）。在终端按 `Ctrl+C` 停止 API 与 Web（PostgreSQL 保持运行）。

常用可选环境变量：`LIFEOS_SEED_DEMO=false`（不写入演示数据）、`LIFEOS_OWNER_PASSWORD`、`LIFEOS_STORAGE_ROOT`、`LIFEOS_MAX_UPLOAD_BYTES`（默认 5 MiB）、`API_PORT`、`WEB_PORT`。详见 `.env.example` 与 `docs/engineering/P4-06_TO_P4-09_DELIVERY.md`。

## 见微创作入口与统一内容目录（2026-12-23 融合）

LifeOS 主平台新增「卷四 · 见微」板块（`/jianwei`），作为 `jianwei-agent` 创作工作台入口；支持新窗口打开与在 LifeOS 内嵌。NAS 部署由 LifeOS nginx 提供同源反向代理 `/jianwei/` → 见微 `desk:8765`（web 容器加入 `jianwei_default` 网络），无需 SSH 转发；同源不可用时页面自动回退到本机转发地址 `http://127.0.0.1:18765/` 并给出提示。见微与 LifeOS 的自动产出统一归入极空间 `sata12-15193404196/抖音原料Data`：

```text
抖音原料Data/
├── YYYY-MM-DD/       # 见微每日原始日包
├── 见微Vlog/         # 见微归档（原 文档空间/见微Vlog 已整体迁移至此）
└── LifeOS/           # LifeOS 自动产出统一位置
```

详见 `docs/engineering/JIANWEI_FUSION.md`（含同源反代实现与验证、迁移校验、见微侧配置调整、回滚与 NAS 部署绑定挂载说明）。

## Docker 本地部署（已就绪）

在 NAS 源码目录执行（需要本机 Docker Desktop 已启动）：

```bash
pnpm build            # 构建 API/Web 产物与 3 个镜像（lifeos-api / lifeos-web / lifeos-db-init）
pnpm docker:up        # 启动 db → db-init → api-init → api → web，并等待健康检查通过
# 浏览器打开 http://127.0.0.1:8080，登录 owner / lifeos-local-demo-2026
pnpm docker:down      # 停止容器（保留数据卷 lifeos-local-pgdata / lifeos-local-storage）
pnpm docker:down -- --reset   # 停止并清空数据卷，下次启动重新初始化与写入演示数据
```

- 仅 `web` 发布 `127.0.0.1:8080`；`api`、`db` 只在内部网络；`db` 网络为 `internal: true`。
- 首次 `up` 自动生成 `$HOME/.cache/lifeos/docker.env`（mode 600，随机 hex 数据库口令与本地 Owner 凭据，不进入仓库）。
- 初始化幂等：数据库迁移仅在对象缺失时执行；只在无 ACTIVE OWNER 时创建 Owner；仅在工作空间为空时写入 5 条记录 + 1 份文档。
- 加固：`db-init`/`api-init`/`api`/`web` 使用只读根文件系统、`cap_drop: ALL`、`no-new-privileges`、非 root 运行；基础镜像按 tag + digest 固定（Node 26.15.1、PostgreSQL 18.7、nginx-unprivileged 1.29-alpine）。
- 完整说明见 `docs/engineering/P4-10_BUILD_DOCKER_DEPLOY.md` 与 `infrastructure/compose/README.md`。

## 当前目录

```text
LifeOS_App/
├── apps/
│   ├── web/                 # Vue 3 + Pinia + vue-router 前端（登录 + 首页/收件箱/时间轴/搜索/资料库/我的）
│   ├── api/                 # NestJS 模块化单体 API（健康检查 + 认证模块 + 内容模块）
│   └── worker/              # 独立后台任务进程壳
├── packages/
│   ├── contracts/           # API/领域共享契约（时间、认证会话、记录/文档/审计/仪表盘/搜索/导出）
│   ├── domain/              # 纯领域规则（时间精度 calendarTime）
│   ├── database/            # 手写 SQL 迁移 0001–0006（IAM 6 表 + core 4 表）+ 数据访问层 + 凭据/认证函数
│   ├── permissions/         # 默认拒绝的授权策略
│   ├── storage/             # StoragePort 契约、逻辑 key 校验与 PosixStorageAdapter
│   ├── model-gateway/       # AI 模型网关接口（无供应商实现，AI 关闭）
│   ├── connector-sdk/       # 外部系统只读连接器契约
│   └── ui/                  # 共享 UI 基础组件（敏感等级徽标）
├── docs/
│   ├── blueprint/           # 第三阶段冻结蓝图原件
│   └── engineering/         # 工程文档（DevBridge、状态、依赖、测试、任务、授权与交付报告）
├── infrastructure/          # 本地 Docker 部署定义
│   └── compose/             # docker-compose.yml、Dockerfile.api/web/db-init、nginx.conf、说明
├── scripts/
│   ├── dev/                 # start-local.sh 一键本地启动
│   ├── docker/              # build.sh / up.sh / down.sh、init-db.sh、container-init.ts
│   ├── devbridge/           # DevBridge 单向同步与验证脚本
│   ├── bootstrap-owner.mjs  # Owner 初次初始化 CLI（口令经环境变量，不落盘）
│   ├── seed-demo.ts         # 合成演示数据 CLI（5 条记录 + 1 份文档）
│   └── seed-demo-core.ts    # 本地 CLI 与容器初始化共享的演示数据逻辑
├── tests/
│   ├── README.md
│   ├── unit/                # Vitest 单元测试（8 文件）
│   └── integration/         # Vitest 数据库与 API 集成测试（5 文件）
├── AGENTS.md
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── vitest.config.ts
├── vitest.integration.config.ts
├── tsconfig.base.json
├── tsconfig.core.json
└── package.json
```

## 工程状态

| 项目 | 状态 |
|---|---|
| 源码骨架 | 已生成 |
| 工作空间（apps + packages） | 11 个全部登记，均有 `package.json` 与 `tsconfig.json` |
| Node / pnpm | Node 26.15.1（`.nvmrc`）；pnpm 12.30.1（`packageManager`） |
| 依赖安装 | 已通过 DevBridge 安装在 Mac runtime；锁文件在 NAS 源码管理 |
| 类型检查 | 通过：`pnpm typecheck` 覆盖全部 11 个工作空间与测试配置（`noEmit`） |
| 单元测试 | 通过：Vitest 8 个文件、52 个测试 |
| 集成测试 | 通过：5 个文件、50 个测试（本机一次性 PostgreSQL 18.7 `lifeos_p404_dev`） |
| Web | 真实 API 接入：登录页 + 生命首页/统一收件箱/时间轴/全局搜索/资料库/我的 + 卷四·见微入口；Vite 代理 `/api` |
| API | 健康检查 + 认证模块（4 端点）+ 内容模块（13 端点：dashboard、entries、search、documents、audit、export） |
| 数据库 | 仅本机一次性开发实例 `lifeos_p404_dev`（`127.0.0.1:55432`）；6 批手写 SQL 迁移（IAM 6 表 + 凭据/认证函数 + core 4 表与 RLS）；未连接 NAS/生产库 |
| 本地启动 | `pnpm start:local` / `bash scripts/dev/start-local.sh`；默认账号 `owner` / `lifeos-local-demo-2026` |
| 生产构建 | `pnpm build`：esbuild 打包 API（单文件 CJS）与容器初始化脚本；`vite build` 生成 Web 哈希静态资源；产物写入 `$HOME/.cache/lifeos/docker-build` |
| Docker 部署 | `pnpm docker:up`：Compose 项目 `lifeos-local`，仅 `127.0.0.1:8080` 对外；`local-dev` 已验证，`nas-prod` 未执行 |
| Worker | 进程壳，无任务处理器 |
| DevBridge | doctor / sync / install / check / test / status 已实现并验证 |
| Git | 改动保留在工作树供审阅；未自动 commit/push |

## 常用命令（在 NAS 源码目录执行）

```bash
pnpm start:local                              # 一键启动本机开发实例（API + Web，5173）
pnpm build                                    # 生产构建 + 构建 Docker 镜像
pnpm docker:up                                # 启动本地 Docker 部署（http://127.0.0.1:8080）
pnpm docker:down                              # 停止本地 Docker 部署（加 -- --reset 清空数据卷）
bash scripts/devbridge/devbridge.sh doctor   # 环境自检
bash scripts/devbridge/devbridge.sh sync     # NAS -> Mac 单向同步
bash scripts/devbridge/devbridge.sh install  # 在 runtime 安装依赖（frozen lockfile）
bash scripts/devbridge/devbridge.sh check    # 同步 + 全工作空间类型检查
bash scripts/devbridge/devbridge.sh test     # 同步 + Vitest 单元测试
bash scripts/devbridge/devbridge.sh status   # 查看源码与运行镜像状态
```

当依赖发生变化时，需要先在 NAS 源码中更新并审阅 `pnpm-lock.yaml`，然后执行 `install`。详细流程见 `docs/engineering/DEVBRIDGE.md`。

## 工程文档

- `docs/engineering/P4-10_BUILD_DOCKER_DEPLOY.md` — P4-10 构建、Docker 镜像与本地部署交付报告（镜像摘要、验证证据、限制项）
- `docs/engineering/P4-06_TO_P4-09_DELIVERY.md` — P4-06 ~ P4-09 交付报告（迁移校验和、API 表、启动与验证步骤、限制项）
- `docs/engineering/P4-06_AUTHORIZATION.md` — P4-06 ~ P4-09 授权与执行记录
- `docs/engineering/PROJECT_STATUS.md` — 当前工程状态与未完成事项
- `docs/engineering/TEST_STRATEGY.md` — 测试层级、覆盖范围与结果
- `docs/engineering/PHASE4_TASKS.md` — 第四阶段任务状态
- `docs/engineering/DEPENDENCY_BASELINE.md` — 依赖基线与实际锁定版本
- `docs/engineering/DEVBRIDGE.md` — DevBridge 命令、版本校验、隔离与锁机制
- `docs/engineering/LOCAL_DEV_ON_NFS.md` — NFS 开发纪律与日常流程
- `docs/engineering/P4-04_AUTHORIZATION.md` / `P4-04_GATE_D_REPORT.md` — P4-04 授权与交付
- `docs/engineering/P4-05_AUTHORIZATION.md` / `P4-05_GATE_B_REVIEW.md` / `P4-05_GATE_D_REPORT.md` — P4-05 授权、审阅与交付

## 下一步

1. Owner 打开 `http://127.0.0.1:8080`（Docker 部署已运行）或执行 `pnpm docker:up` / `pnpm start:local` 在浏览器验证最终效果（Gate D 确认）。
2. Owner 审阅 `git diff` 并决定是否提交当前改动。
3. 本次未覆盖的能力（文档多版本、导出附件打包、全文检索、AI 网关、Worker 队列、口令重置/MFA 等）与 `nas-prod` 部署（需确定 NAS 容器运行时、数据目录与 TLS/入口）留待后续经授权后展开。
