# P4-06 ~ P4-09 交付报告（Gate D）

**日期：** 2026-12-22
**授权：** `P4-06_AUTHORIZATION.md`（Owner：“继续 P4-06，按方案 A 走，剩余开发计划也由你决定……我只需要启动项目验证最终效果即可”）
**状态：** 开发完成，单元/集成测试与真实启动冒烟通过；待 Owner 启动验证
**环境：** Node 26.15.1 / pnpm 12.30.1 / Vitest 5.1.2 / PostgreSQL 18.7（本机一次性实例 `lifeos_p404_dev @ 127.0.0.1:55432`）

## 1. 交付范围

| 任务 | 交付内容 |
|---|---|
| P4-06 | `core` 内容 schema（entry/document/document_version/audit_log）与 RLS 迁移；`core-repository.ts` 数据访问层；`PosixStorageAdapter`；单元与集成测试 |
| P4-07 | 认证守卫 `SessionGuard`；13 个内容 API 端点；统一错误映射；集成测试 |
| P4-08 | Web 真实 API 接入：登录、应用外壳、首页、收件箱、时间轴、搜索、资料库、我的；Vite `/api` 代理 |
| P4-09 | `scripts/dev/start-local.sh` 一键启动；`scripts/seed-demo.ts` 合成演示数据；文档更新；全量验证 |

## 2. 数据库迁移

| 迁移 | 文件 | SHA-256 | 状态 |
|---|---|---|---|
| P4-06-M1 | `packages/database/migrations/0005_core_schema.sql` | `6823514b5694ed5953a915294265d82c9c54bc74372bbbe838501ac0d4d96dab` | 已在本机一次性库执行 |
| P4-06-M2 | `packages/database/migrations/0006_core_rls.sql` | `2d0fdba5f429a34b673042c503f141b7717e80e04700fee58729ff2742c598d1` | 已在本机一次性库执行 |

要点：

- `core.entry`：标题/正文/时间精度（`UNKNOWN|YEAR|MONTH|DAY|INSTANT|INTERVAL` 对应列）/敏感等级（1–3）/状态（`INBOX|ARCHIVED`）/版本号/幂等键/软删除时间；CHECK 约束保证各时间精度字段一致。
- `core.document` 与 `core.document_version`：单版本记录文件元数据（文件名、MIME、字节数、SHA-256、存储 key）；存储 key 格式与唯一约束。
- `core.audit_log`：动作白名单（`ENTRY_CREATE/UPDATE/ARCHIVE/DELETE`、`DOCUMENT_CREATE/DOWNLOAD`、`EXPORT_CREATE`）、资源类型白名单、metadata JSONB ≤16 KiB。
- 权限：`lifeos_app` 仅 SELECT/INSERT 与 entry/document 列级 UPDATE，无 DELETE；`audit_log` 仅 SELECT/INSERT（append-only）；RLS 读取要求 `iam.has_active_context()`，写入要求 `iam.is_workspace_owner(...)` 且创建者等于当前主体；写入统一经 `withIdentityTransaction`。

## 3. 存储适配器

`packages/storage/src/posix-adapter.ts`：

- 暂存区 `rootDir/staging/<uuid>.bin|json`；提升到 `rootDir/vault/<key>` 与 `rootDir/meta/<key>.json`；提升使用原子 `link()` 且不覆盖已有对象。
- 支持 `stage` / `promote` / `discardStaging` / `stat` / `open(key, range)`（ByteRange）/ `remove`。
- 基于文件头内容嗅探 MIME（PNG/JPEG/PDF/GIF/WebP/ZIP/UTF-8 文本/octet-stream），不信任客户端声明。
- 默认 10 MiB 上限；提升前重新校验大小与 SHA-256；key 经 `validateStorageKey` 且解析后不得越出根目录；非法 UUID、越界 key、非法 range、重复提升均拒绝。

## 4. API 端点（全局前缀 `/api/v1`）

认证（P4-05，已有）：`POST /auth/login`、`POST /auth/logout`、`GET /me`、`GET /workspaces`；健康检查：`GET /health/live`、`GET /health/ready`。

内容端点（P4-07 新增，全部经 `SessionGuard`）：

| 方法与路径 | 说明 |
|---|---|
| `GET /dashboard` | 收件箱/时间轴/资料库计数与最近 5 条记录 |
| `GET /entries?status=&q=` | 记录列表（`INBOX`/`ARCHIVED`/`ALL`，可按关键词过滤） |
| `POST /entries` | 创建记录；支持 `Idempotency-Key` 幂等 |
| `GET /entries/:id` | 记录详情 |
| `PATCH /entries/:id` | 编辑记录；必须携带 `version` 乐观锁 |
| `POST /entries/:id/archive` | 归档 INBOX 记录；必须携带 `version` |
| `DELETE /entries/:id?version=` | 软删除记录；必须携带 `version` |
| `GET /search?q=` | 搜索记录（标题/正文）与文档（标题/文件名） |
| `GET /documents` | 文档列表 |
| `POST /documents` | 上传文档（JSON `contentBase64`，默认上限 5 MiB） |
| `GET /documents/:id/download` | 下载文档（`Content-Disposition: attachment`、`nosniff`、`no-store`） |
| `GET /audit?limit=` | 最近操作记录（默认 50，最大 200） |
| `GET /export` | 导出当前空间记录与文档清单（JSON） |

约定：所有非 GET/HEAD/OPTIONS 请求须带 `x-csrf-token`（与登录会话绑定的 CSRF 令牌）；`x-lifeos-workspace-id` 可选，必须属于当前会话的 workspace 列表，否则 403 `WORKSPACE_FORBIDDEN`。错误码：400 `INVALID_REQUEST`/`INVALID_DOCUMENT`、401 `UNAUTHENTICATED`、403 `CSRF_FAILED`/`WORKSPACE_FORBIDDEN`、404 `NOT_FOUND`、409 `VERSION_CONFLICT`、429 `RATE_LIMITED`。

## 5. Web 前端

- 路由：`/login`（公开）、`/` 生命首页、`/inbox` 统一收件箱、`/timeline` 生命时间轴、`/search` 全局搜索、`/documents` 资料库、`/profile` 我的；未登录访问受保护页面重定向到 `/login?redirect=...`。
- `apps/web/src/api.ts`：统一 `ApiError`、会话头（CSRF/workspace）、`/api/v1` 相对路径；`downloadDocument` 解析 `filename*` 并触发浏览器下载。
- 页面能力：登录/登出、空间切换、快速记录、收件箱编辑/归档/删除（降敏需确认）、时间轴按年分组、搜索记录与文档、资料库上传（≤5 MiB，base64）/下载、导出 JSON、最近操作记录。
- Vite 开发服务器代理 `/api` → `http://127.0.0.1:3100`（`changeOrigin: false`）。

## 6. 一键本地启动与演示数据

`scripts/dev/start-local.sh`（可通过 `pnpm start:local` 调用）执行顺序：

1. 若在 NAS 源码目录调用，先单向同步到 `$HOME/.cache/lifeos/runtime`，随后在运行镜像中执行后续步骤；
2. 读取 `$HOME/.cache/lifeos/pg-p404.credentials`（或已有 `LIFEOS_TEST_*_URL` 环境变量）；若本机 PostgreSQL 18 未运行则用 `pg_ctl` 启动并等待就绪；
3. 检查 `core.entry` 表与 `entry_select` 策略，缺失时依次执行 `0005_core_schema.sql`、`0006_core_rls.sql`；
4. 若不存在 ACTIVE OWNER，则用 `scripts/bootstrap-owner.mjs` 创建默认 Owner（`owner`；密码默认 `lifeos-local-demo-2026`，可用 `LIFEOS_OWNER_PASSWORD` 覆盖），并在 `$HOME/.cache/lifeos/local-owner.env`（mode 600）记录本次本地演示凭据；
5. 若空间为空（无 entry 与 document），运行 `scripts/seed-demo.ts` 写入 5 条合成记录（3 条归档、2 条收件箱未知时间）与 1 份合成文档（`photo-album-notes.txt`）；已有数据则跳过并输出 `{"seeded":false,"reason":"workspace already has data"}`；
6. 启动 API（`127.0.0.1:3100`，日志 `$HOME/.cache/lifeos/api.log`）与 Web（`127.0.0.1:5173`，日志 `$HOME/.cache/lifeos/web.log`），等待健康检查通过后打印访问地址、登录名与密码；`Ctrl+C` 同时停止 API 与 Web（PostgreSQL 保持运行）。

关键环境变量：`LIFEOS_STORAGE_ROOT`（默认 `$HOME/.cache/lifeos/data/storage`）、`LIFEOS_MAX_UPLOAD_BYTES`（默认 5 MiB）、`LIFEOS_SEED_DEMO=false`（跳过演示数据）、`LIFEOS_OWNER_PASSWORD`、`LIFEOS_OWNER_LOGIN`、`API_PORT`/`API_HOST`、`WEB_PORT`、`LIFEOS_API_DATABASE_URL`/`LIFEOS_MIGRATOR_DATABASE_URL`。

## 7. 验证证据

- `devbridge.sh check`（同步到运行镜像 + 11 个工作空间与测试配置类型检查）：通过。
- 单元测试：**8 文件 / 52 测试通过**（原 48 + `posix-storage.test.ts` 4）。
- 集成测试：**5 文件 / 50 测试通过**（IAM 17、认证数据库 11、认证 HTTP 14、core 4（C01–C04）、core-api 4（K01–K04））；每个用例后清空一次性库，运行结束后库中残留为 0。
- 冷启动验证：PostgreSQL 停止、库为空、存储目录为空、无本地 Owner 凭据的状态下运行 `start-local.sh`，脚本自动启动 PostgreSQL、执行 bootstrap（`[lifeos] 初始化本地 Owner 与默认空间`）、写入演示数据（`{"seeded":true,"entries":5,"archived":3,"documents":1}`）并启动 API/Web；`GET /api/v1/health/live`（直连与经 Vite 代理）均返回 200，`GET /` 返回 200。
- 真实 HTTP 冒烟（经 Vite 代理 `http://127.0.0.1:5173`）：登录 200 并返回 CSRF、`/me`、`/workspaces`；仪表盘计数 `inbox 2 / timeline 3 / documents 1`、最近 5 条；收件箱 2 条；搜索“河岸”命中 1 条记录、搜索文件名 `photo` 命中 1 份文档；文档下载返回 `text/plain; charset=utf-8` 与附件头；导出 5 条记录 + 1 份文档；审计包含 `ENTRY_CREATE/UPDATE/ARCHIVE` 与 `DOCUMENT_CREATE/DOWNLOAD`、`EXPORT_CREATE`；无 CSRF 写请求 403 `CSRF_FAILED`；创建幂等返回同一 ID；编辑版本 2、归档、软删除；登出 204 后 `/me` 返回 401。所有页面与组件模块经 Vite 请求编译返回 200。
- 修复项：`CoreService` 中同一 pg client 上的并发查询改为顺序执行（移除 `Promise.all`，消除 pg 驱动弃用告警）；集成测试增加 `afterEach` 全量清理避免夹具残留影响首次启动；`start-local.sh` 冷启动修复（`pg_ctl` 显式指定 `-p 55432 -c listen_addresses=127.0.0.1`，避免实例回落到默认 5432；修正 bash 3.2 下 `$PGDATA` 后紧跟全角标点的变量解析，改为 `${PGDATA}`）。

## 8. 限制与未实现

- 文档仅支持单版本上传（无新版本追加、无文档删除/改名接口）；导出为记录与文档元数据 JSON，不含二进制附件打包。
- 搜索为 `lower(...)` 子串匹配，未引入全文检索或向量检索。
- AI 能力关闭：未接入 `model-gateway` 供应商，Web 侧标注“AI 已关闭”。
- 认证限制沿用 P4-05：无口令修改/重置、MFA、会话轮换、分布式限流。
- 未执行 Build、未部署、未使用 Docker、未修改 NAS 服务、未连接非本机数据库、未 Git commit/push。
- 旧 `apps/web/src/archive.ts` 仍保留在仓库中但不再被路由页面引用，待后续清理决策。

## 9. Owner 验证步骤

```bash
cd "<NAS>/LifeOS系统/LifeOS_App"
pnpm start:local        # 或 bash scripts/dev/start-local.sh
```

1. 打开 `http://127.0.0.1:5173`，使用 `owner` / `lifeos-local-demo-2026` 登录；
2. 在“生命首页”确认统计为收件箱 2、时间轴 3、资料库 1；
3. 在“统一收件箱”编辑/归档/删除记录，或用“＋ 快速记录”新建；
4. 在“生命时间轴”查看按年分组的 3 条归档记录；
5. 在“全局搜索”搜索“河岸”或上传文档后的关键词；
6. 在“资料库”上传 ≤5 MiB 文件并下载，确认文件名与内容一致；
7. 在“我的”导出 JSON、查看最近操作记录、退出登录；
8. 在终端按 `Ctrl+C` 停止 API 与 Web。
