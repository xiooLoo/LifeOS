# P4-10 生产构建、Docker 镜像与本地部署交付报告

**日期：** 2026-12-22
**授权：** Owner 在 P4-06 ~ P4-09 交付后指示“把 Build、部署、Docker 也一起做了”
**部署目标：** `local-dev`（本机 Docker Desktop，Docker Compose，仅 `127.0.0.1:8080` 对外）——`nas-prod` 仍不在本次范围（需另行确定 NAS 侧容器运行时、数据目录与网络入口）
**状态：** 构建、镜像构建、容器部署、端到端冒烟、重启持久化验证全部完成；Docker 服务栈当前保持运行

## 1. 环境与基础镜像

| 组件 | 版本 / 引用 | 说明 |
|---|---|---|
| Docker Desktop（macOS arm64） | Engine 29.5.2 / API 1.54 / Compose v2 | 本机守护进程，构建与运行均在本机 |
| Node 运行时镜像 | `node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214` | API 镜像基础镜像 |
| PostgreSQL 镜像 | `postgres:18.7@sha256:5bf055c7e002b432aea71501b03b09c53097f68e4456a87529efb48637fae579` | 数据服务与 db-init 基础镜像；不发布端口 |
| Nginx 镜像 | `nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6` | Web 静态服务 + 反向代理，非 root 8080 |
| 浏览器构建工具 | esbuild 0.28.2（既有开发依赖树）、Vite 8.4.5 | 未新增任何 npm 依赖，`pnpm-lock.yaml` 未变 |

## 2. 构建产物（Build）

所有产物写入 `$HOME/.cache/lifeos/docker-build/`（不进入源码仓库，NFS 源码目录无 `dist`）：

| 产物 | 路径（构建目录内） | 大小 | SHA-256 |
|---|---|---:|---|
| API 生产包 | `api/dist/main.cjs` | 3.2 MB | `aef732607348df087efd905df3461e4357f29578b16e57436e15d28239a78213` |
| 容器初始化包 | `api/dist/container-init.cjs` | 219 KB | `163f3e55f8a856e877438573de953cba7059ad0ed6780564e1049c1fb70a7e1f` |
| Web JS | `web/site/assets/index-DkMoP_5C.js` | 145.7 KB | `028177b0fc0a68227fbfeb31b6f6f2d25175ab8d434d003a9f9d8b6c5b4d43ca` |
| Web CSS | `web/site/assets/index-_JVSlbnj.css` | 22.1 KB | `ea656d3c0fec24f5767c58cd0c9cde1b4cf5b955da4fd7c1e6353b8056a4921` |

- **API**：`esbuild` 将 `apps/api/src/main.ts` 及其依赖（NestJS、Fastify、`pg`、工作空间包）打包为单文件 CJS（`format=cjs`，`target=node26`）。NestJS 仅在可选功能中懒加载的 peer 模块（`@nestjs/microservices`、`@nestjs/platform-express`、`@nestjs/websockets/socket-module.js`、`@fastify/multipart`、`@fastify/static`、`@fastify/view`、`class-validator`、`class-transformer`、`pg-native`）标记为 external，本 API 不触发这些路径。`main.ts` 改为 `bootstrap().catch(...)` 启动，避免顶层 `await` 与 CJS 打包冲突。
- **容器初始化**：`scripts/docker/container-init.ts` 打包为 `container-init.cjs`；DB 口令仅经环境变量传入，日志仅输出是否 bootstrap/seed 与工作空间 ID，不输出口令或哈希。
- **Web**：`vite build` 生成哈希静态资源（`apps/web` 默认构建，复制到构建目录）。
- **db-init**：`scripts/docker/init-db.sh` 与 `packages/database/migrations/0001`–`0006`。

## 3. 镜像

| 镜像 | 基础 | 大小 | 说明 |
|---|---|---:|---|
| `lifeos-api:local` | `node:26.15.1-bookworm-slim` | 380 MB | `USER node`（UID 1000），`read_only` 根文件系统，仅 `/data/storage` 卷可写 |
| `lifeos-web:local` | `nginxinc/nginx-unprivileged:1.29-alpine` | 81.8 MB | `USER 101`，静态资源 + `/api` 反向代理，仅该服务发布 `127.0.0.1:8080` |
| `lifeos-db-init:local` | `postgres:18.7` | 695 MB | `USER postgres`，一次性执行角色创建与迁移 |

构建方式：`scripts/docker/build.sh`（从 NAS 源码目录调用时先执行 DevBridge 单向同步，再在 Mac runtime 中构建并 `docker build`）；根脚本 `pnpm build`。

## 4. Compose 架构（`infrastructure/compose/docker-compose.yml`）

```text
宿主机 127.0.0.1:8080
   └─ web（lifeos-web:local，nginx 非 root）
        ├─ /             → 静态文件 + SPA fallback（index.html）
        ├─ /api/*        → proxy_pass http://api:3100
        └─ /healthz      → 200 ok
             │ app 网络
   ┌─────────┘
   api（lifeos-api:local，node dist/main.cjs）
     ├─ app 网络（web ↔ api）
     └─ db 网络（internal: true）→ db：5432
          └─ db（postgres:18.7，仅 db 网络，不发布端口；卷 lifeos-local-pgdata）

一次性初始化（启动依赖链）：
  db (healthy) → db-init (exit 0) → api-init (exit 0) → api (healthy) → web
```

- **`db`**：`POSTGRES_USER=lifeos_migrator`、随机 hex 口令；`POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256`；数据卷 `lifeos-local-pgdata` 挂载至 `/var/lib/postgresql`（PostgreSQL 18 官方镜像新布局）。
- **`db-init`**：`init-db.sh` 创建/更新 `lifeos_app` 登录角色（无特权）并授予 `CONNECT, TEMPORARY`；按对象存在性幂等执行 0001–0006 迁移。日志可见 6 个迁移逐一应用与重复启动时 `already applied`。
- **`api-init`**：`node dist/container-init.cjs` 先检查 ACTIVE OWNER：不存在则用 Argon2id 创建默认 Owner（`owner` / `lifeos-local-demo-2026`，`LIFEOS_OWNER_*` 可覆盖），随后调用共享的 `scripts/seed-demo-core.ts` 写入 5 条合成记录与 1 份合成文档（已有数据则跳过）。输出两行 JSON 日志。
- **`api`**：`NODE_ENV=production`，`API_HOST=0.0.0.0`、`API_PORT=3100`；`LIFEOS_API_DATABASE_URL` 使用 `lifeos_app` 角色；`LIFEOS_COOKIE_SECURE=false` 仅用于本机 http 验证；`LIFEOS_STORAGE_ROOT=/data/storage` 挂载卷 `lifeos-local-storage`；`LIFEOS_MAX_UPLOAD_BYTES=5242880`；健康检查 `node -e fetch(.../health/live)`。
- **`web`**：nginx 配置 `infrastructure/compose/nginx.conf`：`listen 8080`、CSP（`default-src 'self'` 等）、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`；`/assets/` 7 天 immutable 缓存；`/api/` 反代 `api:3100` 且不缓冲；`client_max_body_size 12m`。
- **安全基线**：除 `db` 外的容器 `read_only: true` + `tmpfs: /tmp` + `cap_drop: [ALL]` + `no-new-privileges`；全部容器进程以非 root 运行（实测 UID：db 999 postgres、api 1000 node、web 101 nginx）；不挂载 Docker socket；`db` 网络 `internal: true`；仅 web 绑定 `127.0.0.1:8080`。
- **凭据**：`scripts/docker/up.sh` 首次运行生成 `$HOME/.cache/lifeos/docker.env`（mode 600，内容为随机 hex 数据库口令、本地 Owner 登录名/口令与端口配置），不进入仓库与日志。`LIFEOS_DOCKER_ENV_FILE` 可指定替代路径。

## 5. 脚本与命令

| 命令（在 NAS 源码目录） | 行为 |
|---|---|
| `pnpm build` / `bash scripts/docker/build.sh` | 同步 → esbuild 打 API 与 init 包 → `vite build` → 组装 db-init 上下文 → 构建 3 个镜像 |
| `pnpm docker:up` / `bash scripts/docker/up.sh` | 同步 → 确保 `docker.env` → 缺镜像时自动构建 → `compose up -d` → 等待 `http://127.0.0.1:8080/api/v1/health/live` 就绪 → 打印访问地址、登录名、口令与初始化输出 |
| `pnpm docker:down` / `bash scripts/docker/down.sh` | `compose down`（保留数据卷） |
| `pnpm docker:down -- --reset` 或 `bash scripts/docker/down.sh --reset` | `compose down --volumes`（删除 `lifeos-local-pgdata`、`lifeos-local-storage`；下次启动重新初始化与写入演示数据） |

## 6. 验证证据

1. **构建**：`bash scripts/docker/build.sh` 退出码 0，产出 3 个镜像与上表产物；`devbridge.sh check`（11 个工作空间 + 测试配置类型检查）通过。
2. **全新初始化**（`down --reset` → `up`）：`db-init` 日志显示依次应用 `0001`–`0006`；`api-init` 输出 `{"bootstrapped":true,...}` 与 `{"seeded":true,"entries":5,"archived":3,"documents":1}`；`web`/`api`/`db` 全部 healthy。
3. **Docker 部署端到端冒烟（经 `http://127.0.0.1:8080`，27 项全部 PASS）**：
   - 静态：`GET /` 200（HTML、引用哈希 JS/CSS、CSP/nosniff/X-Frame-Options 头）；哈希 JS/CSS 200 且 JS 带 `immutable` 缓存；SPA 回退 `/inbox?x=1` 返回 index.html；`/healthz` 200。
   - API：经代理 `/api/v1/health/live` 200；登录 200 且 Cookie 含 `HttpOnly`、`SameSite=Strict`；`/me` 200；仪表盘计数 `inbox 2 / timeline 3 / documents 1 / recent 5`；无 CSRF 写请求 403 `CSRF_FAILED`；带 `Idempotency-Key` 创建记录 200 且重复请求返回同一 ID；PATCH 版本 1→2；归档成功；搜索命中归档记录；文本上传 201；下载字节一致且带 `attachment`；文档列表 2；超限（6 MiB）上传返回 400 `INVALID_REQUEST`；导出 6 条记录 + 2 份文档；审计含 `DOCUMENT_CREATE`；登出 204 后 `/me` 401。
4. **重启与持久化**：`docker compose down`（保留卷）后 `up`：`api-init` 输出 `{"bootstrapped":false,"reason":"active owner already exists"}` 与 `{"seeded":false,"reason":"workspace already has data"}`；重启前创建的冒烟记录（搜索命中 1 条）、上传文档（2 份）与仪表盘计数（2/4/2）全部保留；存储卷中 2 份文档的 `vault/` 与 `meta/` 文件完整。
5. **重置后终态**：最后一次 `down --reset` → `up` 后为干净演示状态（收件箱 2、时间轴 3、资料库 1、最近 5 条）；三个容器 healthy，服务栈保持运行。
6. **回归测试**：单元 8 文件 / 52 测试通过；集成 5 文件 / 50 测试通过（`core-api` K04 新增超限上传断言）；本地 `lifeos_p404_dev` 仍为空库（集成测试 `afterEach` 清空）。

## 7. 过程中发现并修复的缺陷

- **大文件上传返回 500**：`apps/api/src/core/validation.ts` 原 base64 正则使用嵌套量词 `(?:[A-Za-z0-9+/]{4})*`，对 5 MiB 以上 base64 字符串触发 V8 `RangeError: Maximum call stack size exceeded`，而控制器在 `try` 外调用解析函数，异常被统一过滤器映射为 500。修复：先按 `Math.ceil(maxUploadBytes / 3) * 4 + 4` 拒绝超限载荷，再将正则改为线性 `^[A-Za-z0-9+/]+={0,2}$`（长度 4 的倍数另行校验）；`tests/integration/core-api.test.ts` K04 增加 5 MiB + 1 字节上传应返回 400 `INVALID_REQUEST` 的回归断言；重新构建镜像后 Docker 部署实测返回 400。
- **PostgreSQL 18 卷路径**：官方 18.x 镜像数据卷挂载点改为 `/var/lib/postgresql`（/`data` 子目录不再使用），首次启动失败后修正 compose 挂载路径并通过全新初始化验证。
- **容器初始化包 ESM 运行失败**：`pg`（CJS）在 ESM 单文件包中触发 `Dynamic require of "events" is not supported`；将 `container-init.ts` 改为无顶层 `await` 并以 CJS 打包解决。
- **`build.sh`/`down.sh` 变量边界**：macOS bash 3.2 将 `$VAR` 后紧跟全角标点视为变量名的一部分，统一改为 `${VAR}`。

## 8. 限制与未完成

- **未部署到 `nas-prod`**：蓝图明确规定 `nas-prod` 需另行批准，真实数据目录、网络入口、域名与端口尚未确定；本次为 `local-dev` Docker Compose 部署（本机验证），镜像与 compose 可按同一结构迁移到具备 Docker 运行时的目标主机。
- 未配置 HTTPS/TLS 终止与反向代理鉴权；`LIFEOS_COOKIE_SECURE=false` 仅适用于 `http://127.0.0.1` 本地验证，生产环境应改为 `true` 并置于 TLS 之后。
- 容器为单实例部署，无自动扩缩容、无日志采集/监控栈、无自动备份任务（备份/恢复仍为后续任务）。
- 镜像通过构建目录打包（非 Docker 内多阶段 `pnpm install`），因此构建依赖本机 runtime 的 `node_modules`；CI 中重建需先执行 `devbridge.sh install` 或补充多阶段 Dockerfile。
- 未执行 Git commit/push；改动保留在工作树供 Owner 审阅。
- 业务限制沿用 P4-06 ~ P4-09：文档单版本、导出不含二进制、搜索为子串匹配、AI 关闭、无口令重置/MFA 等。

## 9. 使用说明

```bash
# 在 NAS 源码目录执行（需 Docker Desktop 已启动）
pnpm build          # 可选：手动重建产物与镜像
pnpm docker:up      # 首次或镜像缺失时会自动构建；启动并等待就绪
# 浏览器打开 http://127.0.0.1:8080，登录 owner / lifeos-local-demo-2026
pnpm docker:down    # 停止（保留数据）
pnpm docker:down -- --reset   # 停止并清空数据卷（下次启动重新初始化演示数据）
```

日志与诊断：`docker compose -p lifeos-local -f <runtime>/infrastructure/compose/docker-compose.yml --env-file ~/.cache/lifeos/docker.env logs -f`。
