# WB-R2B-W3 构建、Docker 部署验证与领域 API 交付报告

**日期：** 2026-12-25
**范围：** 本机 Docker Desktop（`lifeos-local`）构建与端到端验证；W3 领域 API 切片；NAS 部署通道核查（只读）
**状态：** 本机 `lifeos-local` 已运行在 `0001–0011` 迁移与最新镜像上并验证通过；**NAS `lifeos` 运行库尚未更新**（无受控通道，未执行）。

## 1. 构建结果

| 项目 | 结果 |
|---|---|
| 命令 | `bash scripts/docker/build.sh`（NAS → Mac runtime 单向同步后执行） |
| 退出码 | 0 |
| 产物 | `$HOME/.cache/lifeos/docker-build/{api,web,db-init}`（源码仓库无 `dist`） |
| 镜像 | `lifeos-api:local` 380MB `1a9dd42f8b0c`；`lifeos-web:local` 81.9MB `8c0eecbba618`；`lifeos-db-init:local` 695MB `2a7981fe844a`（W3 重建后的镜像 ID） |

### 过程中修复与处理

1. **`build.sh` 迁移复制通配缺陷（已修复）**：原 `cp packages/database/migrations/000*.sql` 只匹配 `0001`–`0009`，`0010_core_extension.sql` 未进入 `db-init` 镜像，导致容器内 `psql: /migrations/0010_core_extension.sql: No such file or directory` 且 `db-init` 退出 1。改为 `[0-9][0-9][0-9][0-9]_*.sql` 后，14 个迁移文件（含 `0011`）全部打包。
2. **Docker 镜像源瞬时 EOF**：本机配置了三个公共镜像加速源，构建初期 `postgres`/`node` 清单请求返回 `EOF`。先手动 `docker pull` 对应基础镜像（`postgres:18.7`、`node:26.15.1-bookworm-slim`、`nginxinc/nginx-unprivileged:1.29-alpine`）后，镜像构建成功。未修改本机 Docker 守护进程配置。

## 2. 本机 Docker 部署与迁移验证

- `bash scripts/docker/up.sh`：从空卷全新初始化成功，Compose 项目 `lifeos-local` 的 `db`/`api`/`web` 均 healthy，`db-init`、`api-init` 退出 0。
- 首次初始化日志：`applying 0001`–`0010`（其中 `0001–0009` 在半初始化卷上重跑时显示 `already applied`，`0010` 实际应用）；最新一轮重启日志：`0011_audit_domain_actions.sql` 应用成功，其余全部 `already applied`。
- 运行库结构：业务 schema `core/iam/memory/ops/search/vault`，共 28 张业务表（`0010` 新增 13 张）。
- 重启持久化：`down.sh`（保留卷）→ `up.sh` 后 `api-init` 输出 `{"bootstrapped":false,"reason":"active owner already exists"}` 与 `{"seeded":false,"reason":"workspace already has data"}`；`core.entry` 6 行、`core.document` 2 行保留，14 个迁移文件全部 `already applied`。

## 3. 本地部署端到端冒烟

脚本：`/tmp/lifeos_smoke.sh`（临时文件，未入仓库；仅访问 `127.0.0.1:8080`，合成数据）。

- 首轮 37 项中 35 项通过、2 项失败；失败均因脚本向 `POST /export` 未传 `confirmed: true`。补齐后 `EXPORT_HTTP=200`、`scope=METADATA_ONLY`、`counts={entries:6,documents:2}`、`complete=true`，未确认返回 400。**最终 37/37 通过**。
- 覆盖：静态资源与 CSP/nosniff/X-Frame-Options、哈希资源 200、SPA 回退、`/healthz`、`/api/v1/health/live`、匿名 401、登录与 Cookie `HttpOnly`/`SameSite=Strict`、`/me`、仪表盘、无 CSRF 写请求 403、幂等创建与重放同 ID、乐观锁 1→2、过期版本 409、归档、搜索命中归档记录、上传 201 且 SHA-256 一致、下载字节一致、列表、6MB 超限 400、导出、审计含 `DOCUMENT_CREATE`、登出后 401。

## 4. W3 领域 API 切片

| 类别 | 内容 |
|---|---|
| 迁移 | `packages/database/migrations/0011_audit_domain_actions.sql`：扩展 `audit_log` 的动作与资源类型白名单（新增 `PERSON_CREATE`、`PLACE_CREATE`、`RELATION_CREATE`、`TAG_CREATE`、`TAG_ATTACH`、`MEMORY_CREATE`、`MEMORY_UPDATE`、`INBOX_ITEM_CREATE` 及对应资源类型）；`init-db.sh` 增加幂等检查 |
| 仓储 | `packages/database/src/extension-repository.ts` 追加 `listPersons/listPlaces/listRelations/listTags/listMemories/listVaultDocuments/listInboxItems` |
| 服务 | `CoreService` 新增领域方法，复用 `withAuthz` 加载 `@lifeos/permissions` 上下文；写入记录审计；记忆更新走乐观锁并映射 409；关系/标签外键错误映射 `INVALID_REFERENCE`；标签重名 409 |
| 控制器 | `GET entities`、`GET/POST people`、`GET/POST places`、`GET/POST relations`、`GET/POST tags`、`POST tags/:tagId/entities/:entityId`、`GET/POST memories`、`PATCH memories/:entityId`、`GET vault/documents`、`GET/POST inbox-items` |
| 校验 | 新增 `apps/api/src/core/extension-validation.ts`（UUID、长度、枚举、日期、经纬度、置信度、版本、幂等键等） |
| 测试 | 新增 `tests/integration/wb-r2b-domain-api.test.ts`（D01 人物/地点/关系/标签/实体 + 审计；D02 记忆创建/列表/乐观锁 409/404；D03 统一收件箱 CSRF 403 与幂等重放） |

**验证结果（2026-12-25 实跑）：**

- `bash scripts/devbridge/devbridge.sh check`：11 工作空间 typecheck 通过
- `pnpm lint`：通过；新增/修改文件经 Prettier 格式化
- `bash scripts/devbridge/devbridge.sh test`：单元 13 文件 / **102 通过**
- `bash scripts/test/run-integration.sh`：隔离库按序应用 `0001–0011`，集成 12 文件 / **86 通过**，测试库已 drop
- 部署实例 W3 冒烟：`POST people/places/relations/tags/memories/inbox-items`、`PATCH memories`、全部 `GET` 列表、无 CSRF 403 均通过（20 项首轮 19 通过；`POST tags/:tagId/entities/:entityId` 首轮 400 为脚本在空请求体上附加 JSON `content-type` 所致，改发 `{}` 后返回 200 并写入 `TAG_ATTACH` 审计）

**权限说明：** `@lifeos/permissions` 当前仅建模 `EVENT/INBOX/DOCUMENT/MEMORY/AUDIT/EXPORT/WORKSPACE`。人物/地点/关系/标签/收件箱等领域记录暂以 `WORKSPACE` 集合资源判定（Owner 通过；其他主体需显式 ALLOW，默认拒绝不变）；记忆更新使用 `MEMORY` 资源 `UPDATE`。后续如需更细粒度，应新增资源类型并补 ADR。

## 5. 尚未完成的 W3 项

- SSE 只读状态通知（不含私人正文）
- OpenAPI 3.1 新路径与契约一致性自动化测试
- Vault 上传/多版本写入 API（当前仅 `GET vault/documents` 只读列表）
- 事件/来源/版本只读 API、规范空间路径
- `vault.inbox_item` 的 FILE 类型（需与 Vault 上传联动）
- AT 级验收用例与并发冲突 412 语义复核

## 6. NAS 部署验证现状（已由 §9 更新，保留历史记录）

- 本机 Docker Desktop 与 NAS 上的 Docker 守护进程相互独立：本机 `docker ps/compose ls` 仅见本次创建的 `lifeos-local`；`/var/run/docker.sock` 指向本机 Docker Desktop。
- 只读核查：`SATA/Docker/Life` 为空目录；`SATA/Docker` 下未找到 `lifeos` 相关 Compose 文件；极空间 MCP 工具本会话未注入。未读取任何凭据/密钥，未探测 NAS 其他容器。
- 因此**无法从本机更新 NAS 的 `lifeos` Compose 项目**。要在 NAS 生效，需要以下任一通道（Owner 决定）：
  1. 在极空间 Docker 界面提供项目配置或允许通过受控方式执行：更新三个镜像（`lifeos-db-init`、`lifeos-api`、`lifeos-web`）为新构建版本，先运行 `db-init` 应用 `0007–0011`，再重启 `api`/`web`；并确认升级前存在可恢复备份；
  2. 提供受控执行通道（如 NAS 侧脚本环境/受权 SSH，不交付明文口令给我），由我执行镜像更新、迁移预检与冒烟；
  3. 由 Owner 按本文档与 `WB-R1_W1_PRECHECK_REPORT.md` 在 NAS 侧操作，我提供逐步命令与结果核对清单。

## 7. 回滚

- 本机：`pnpm docker:down` 保留卷；迁移为加性/替换约束，`0011` 回滚可恢复原 CHECK 白名单；禁止 `down -v` / `--volumes` / `--reset` 代替回滚。
- NAS：未执行任何变更，无回滚需要。

## 8. 待 Owner 决策

1. NAS `lifeos` Compose 的更新通道选择（见 §6）。
2. 是否批准 `0011` 审计白名单扩展及领域 API 以 `WORKSPACE` 资源授权的临时方案（或将 PERSON/PLACE 等纳入 `@lifeos/permissions`）。
3. 是否继续推进 W3 剩余项（SSE、OpenAPI 契约、Vault 多版本写入），或先进入 W4 UI 补齐。

## 9. NAS `lifeos` Compose 部署落地（2026-12-25，已生效）

**通道与工具：** Owner 安装极空间官方 Skill `zspace-nas-agent-toolkit 0.3.11`（`~/.workbuddy/skills/zspace-nas-agent-toolkit`），完成 OAuth 绑定（`status`/`doctor` 均 `ok`，云代理 `https://oauth.zconnect.cn`，账号 `15193404196`，NAS `Z044…Z558`），通过官方 CLI `docker images import`、`docker compose rebuild` 操作 NAS 项目；未读取任何 `env/*.env` 凭据，未触碰 NAS 其他项目。

**架构问题与修正：** 本机 Apple Silicon Docker 默认构建 `linux/arm64`，首次导入后 `lifeos-db-init` 报 `exec format error`。随后以 `DOCKER_BUILDKIT=0 docker pull --platform linux/amd64` 预拉三个固定 digest 基础镜像，再用 `docker buildx build --platform linux/amd64 --load` 从干净上下文（排除 NFS `._*` AppleDouble 文件）重构建三个 `lifeos-*:nas` 镜像，导出 tar 并经官方 CLI 导入，核验 `Os=linux, Architecture=amd64`（NAS PostgreSQL 为 `x86_64-pc-linux-gnu`）。云代理导入 161MB 的 `db-init` 多次瞬时 `unexpected EOF`，重试后成功。

**部署与迁移结果：**

- 更新前备份：`$HOME/.cache/lifeos/backups/LifeOSDeploy-pre-W1W3-20261225.tar.gz`（不含 `env`）。
- NAS 部署目录同步：`api/dist/{main.cjs,container-init.cjs}`、`api/package.json`、`db-init/init-db.sh`、`db-init/migrations/0001–0011`（14 个 SQL）；`docker-compose.yml` 未改动。
- `docker compose rebuild`（`start:true, pull:false`）任务 `1798182175717131384` 终态 `completed`。
- `lifeos-db-init` 退出码 0，日志确认：创建角色 `lifeos_worker (NOLOGIN)`，`0001–0006` 均 `already applied`，按序应用 `0007_document_workspace_fk.sql`、`0008_entity_event_source_revision.sql`、`0008_rls.sql`、`0009_ops_job_outbox.sql`、`0009_rls.sql`、`0010_core_extension.sql`、`0010_rls.sql`、`0011_audit_domain_actions.sql`，输出 `database initialization complete`。
- `lifeos-api-init` 退出码 0（`active owner already exists`、`workspace already has data`，演示数据未被重置）。
- 运行容器：`lifeos-db`（postgres:18.7 固定 digest，healthy）、`lifeos-api`（新 amd64 镜像 `sha256:f4aaf654…`，healthy，日志含 W3 `/memories`、`/vault/documents`、`/inbox-items` 等路由且 `Nest application successfully started`）、`lifeos-web`（新 amd64 镜像 `sha256:76bf4ec0…`，healthy）。

**验证边界：** 本机当前网段 `10.160.10.9` 无法直连 NAS `192.168.3.29:18080`（curl 超时），故未从本机对该地址执行 HTTP 冒烟；NAS 侧通过容器健康检查、init 日志和任务终态验证。待 Owner 在同网段访问 `http://192.168.3.29:18080` 做页面与登录复验。

**遗留：** NAS `LifeOSDeploy/import/` 下三个镜像 tar（约 259MB）为本次导入临时文件，NFS 侧 `rm` 返回 `Operation not permitted`（沙箱写入限制），未删除；不影响服务运行，可由 Owner 手工清理。

## 10. NAS A1/A2 增量部署与冒烟（2026-12-25，已生效）

- 依据 `WB-R5_FEATURE_PLAN_BY_MENU.md` §7 完成 A1（首页契约与卡片）+ A2（收件箱审核流），新增迁移 `0012_inbox_review_audit.sql`。
- 更新前备份：`$HOME/.cache/lifeos/backups/LifeOSDeploy-pre-A1A2-20261225.tar.gz`（不含 `env` 与 `import`）。
- 镜像：`linux/amd64` 重构建 `lifeos-api:nas`（`sha256:ac42fbd0…`）、`lifeos-db-init:nas`（`sha256:4f1ed7f1…`）；官方 CLI 云代理导入大文件多次 `unexpected EOF`，改由极空间 Docker GUI「导入 → 从极空间导入」成功导入；`web` 静态资源通过宿主绑定挂载同步至 `index-CqKIdHvA.js` / `index-C3GzC1-1.css`。
- 重建：`docker compose rebuild` 任务 `1798195363887935739` 终态 `completed`；`db-init` 退出码 0，日志显示 `0001–0011 already applied`、按序应用 `0012_inbox_review_audit.sql`、`database initialization complete`；`api-init` 退出码 0；`db/api/web` 均 healthy；API 日志含 `Mapped {/api/v1/inbox-items/:id/review, POST}`。
- 冒烟通道更新：本机虽仍无法直连 `192.168.3.29:18080`，但极空间客户端内嵌 LifeOS 窗口的本地代理 `http://127.0.0.1:10009` 可达。经该代理只读冒烟：`/dashboard` 返回 `pendingReviewCount=0`、`lastExportAt=null` 与既有计数（inbox=2、timeline=4、document=1），`/inbox-items` 为空，非法 UUID 审核请求 400，Web 首页指向新资源 hash；写路径在隔离库集成测试中验证，未在 NAS 写入测试数据。
- 遗留：`LifeOSDeploy/import/` 下临时镜像 tar（含旧 `lifeos-web-nas.tar` 与本次 `lifeos-api-nas.tar(.gz)`、`lifeos-db-init-nas.tar`，约 339MB）因 NFS `rm` 返回 `Operation not permitted` 未清理，不影响运行。
