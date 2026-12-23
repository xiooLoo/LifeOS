# 见微（jianwei-agent）与 LifeOS 融合说明

**日期：** 2026-12-23
**范围：** 以 LifeOS 为主平台新增「卷四 · 见微」入口；统一极空间自动产出目录到 `sata12-15193404196/抖音原料Data`；迁移原 `文档空间/见微Vlog` 内容。
**状态（2026-12-23 17:35 更新）：** 文件级改动、内容迁移校验、NAS 侧容器重建、项目合并、LifeOS 镜像重建重启均已完成；见微工作台已改为 LifeOS 同源反向代理 `/jianwei/` 接入（见 §4）。极空间 Docker 中见微现为单一 Compose 项目 `jianwei`（6 个服务容器，运行中 6/6）；NAS 操作通过极空间桌面客户端 Docker 界面执行（本机网络无法直连 NAS 192.168.3.29:10000 SSH，极空间客户端经云端中转可用）。

## 1. 统一内容目录

极空间统一根目录：`sata12-15193404196/抖音原料Data`
- Mac NFS：`.../Z4Pro+/ZSPACE/sata12-15193404196/抖音原料Data`
- NAS 容器宿主路径：`/tmp/zfsv3/sata12/15193404196/data/抖音原料Data`

```text
抖音原料Data/
├── .jianwei-export                  # 见微交付标记
├── YYYY-MM-DD/                      # 见微每日原始日包（atelier / delivery 已写入此根）
├── 见微Vlog/                        # 见微归档（vlog 服务导出，保留 .jianwei-export）
│   └── YYYY-MM-DD/见微-编号-v版本/
└── LifeOS/                          # LifeOS 自动产出预留（YYYY-MM-DD/）
```

- 原 `nvme11-15193404196/文档空间/见微Vlog` 内容（240 个非 AppleDouble 文件，约 191 MB）已复制到 `抖音原料Data/见微Vlog`，逐文件 SHA-256 全部一致（数量 240=240，缺失/多余/不一致均为 0）。
- 迁移后在原文件系统同父目录保留隐藏备份 `.见微Vlog-已迁移备份-20261223`（240 文件），原路径已不存在；核验后可手动删除备份。
- 新建 `抖音原料Data/LifeOS/` 目录作为 LifeOS 后续自动产出统一位置（当前 LifeOS 尚无服务端自动落盘任务，导出仍经浏览器下载；未来后台任务写入此目录）。
- 未修改 `抖音原料Data/2026-12-21..23` 原有日包与 `.jianwei-export` 标记；未移动/删除任何历史版本。

## 2. jianwei-agent 改动（NAS `nvme11-15193404196/源代码/jianwei-agent`）

备份目录：`.fusion-backup-20261223/`（修改前原文件）。改动文件：
- `vlog/docker-compose.yml`、`vlog/compose.reference.yml`：`/vlog` 挂载从 `../../../文档空间/见微Vlog` 改为 `/tmp/zfsv3/sata12/15193404196/data/抖音原料Data/见微Vlog:rw`。
- `media/docker-compose.yml`：`/sources/vlog` 改为 `/tmp/zfsv3/sata12/15193404196/data/抖音原料Data/见微Vlog`（只读）。
- `app/main.py`：CSP `frame-ancestors` 从 `'none'` 放宽为 `'self' http://127.0.0.1:* http://localhost:*`，允许在 LifeOS 内嵌显示；其余安全头不变。
- `app/library.py`、`app/ui.js`：归档提示文案改为 `抖音原料Data/见微Vlog`。
- `AGENTS.md`、`README.md`、`delivery/README.md`：路径与统一内容布局说明更新。
- 新增 `CONTENT_LAYOUT.md`：统一目录约定与容器重建说明。
- 未改动 `app/library.py` 归档白名单/校验逻辑、数据库、密钥、调度与 atelier/delivery 逻辑；`delivery/submit.py` 仍向 `抖音原料Data` 根目录写 `YYYY-MM-DD`（本就符合统一位置）。

**NAS 容器重建：已执行（2026-12-23 15:36–15:41，经极空间桌面客户端 Docker 界面）**

因本机当前处于 10.160.10.0/24 网段（aTrust 环境），直连 NAS `192.168.3.29:10000` 超时，NFS 由极空间客户端的 ZSpaceMount 经云端中转提供；改由已登录的极空间桌面客户端操作：

1. Compose 项目 `jianwei-vlog` → 项目详情 → `Compose配置`（已显示新的 `/tmp/zfsv3/sata12/15193404196/data/抖音原料Data/见微Vlog:/vlog:rw` 挂载）→ `重新构建` → 确认（保留“创建项目后立即启动”，无删除卷选项）→ 日志 `Container jianwei-vlog-export-1 Recreate`，提示“构建成功”，项目运行中 1/1。容器启动自检 `/vlog/.jianwei-export == jianwei-export-v1` 通过，证明新挂载生效。
2. Compose 项目 `jianwei-media` → 同上 `重新构建` → `Container jianwei-media-library-1 Recreate`，“构建成功”，项目运行中 1/1。
3. Compose 项目 `jianwei-agent` → 项目 ⋮ → `重启` → “操作成功”，运行中 1/1；未点“重新构建”，避免其 compose 中 `${MODEL_*}` 变量在缺少 `.env` 时被解析为空而丢失原有模型配置。

**注意：** 后续如需在 NAS shell 重建，仅需对 `jianwei-vlog` 与 `jianwei-media` 使用 `docker compose -f ... up -d --force-recreate`；`jianwei-agent` 只重启（`docker compose -p jianwei-agent restart` 或原环境重建），不要重建其容器，除非确认 `MODEL_BASE/MODEL_KEY/TEXT_MODEL/IMAGE_MODEL/VOICE_MODEL` 已在项目环境或 `.env` 中正确提供。

说明：重建时旧 `文档空间/见微Vlog` 已不存在（内容已迁新目录，旧目录仅以隐藏备份形式保留）。重建前 vlog 仍挂载旧 inode；现已切换至新目录，新归档直接写入 `抖音原料Data/见微Vlog`。隐藏备份 `.见微Vlog-已迁移备份-20261223` 未再新增文件，待人工确认后清理。

**项目合并：已执行（2026-12-23 16:03–16:15，极空间 Docker 界面）**

1. 创建统一配置源：`jianwei-agent/unified/docker-compose.yml`（项目名 `jianwei`）与 `unified/README.md`；`docker compose config` 本地校验通过。
2. 停止原五个项目（`jianwei-media`、`jianwei-vlog`、`jianwei-atelier`、`jianwei-speech`、`jianwei-agent`；`jianwei-delivery` 此前已停止），未删除卷。
3. 创建空存储目录 `jianwei-agent/deploy`；在极空间 Docker 新增 Compose 项目：项目名 `jianwei`，存储位置 `/M.2/源代码/jianwei-agent/deploy`，从电脑导入 `unified/docker-compose.yml`。极空间将 YAML 写入 `deploy/docker-compose.yml`（与 `unified/docker-compose.yml` 逐字节一致）。
4. 启动结果：`network jianwei_default` 创建；6 个容器 `jianwei-jianwei-kokoro-1`、`jianwei-export-1`、`jianwei-desk-1`、`jianwei-library-1`、`jianwei-relay-1`、`jianwei-painter-1` 全部启动；Compose 列表 `jianwei` 运行中 6/6，容器页均显示正常/运行中。
5. 删除旧项目 `jianwei-agent`、`jianwei-speech`、`jianwei-atelier`、`jianwei-vlog`、`jianwei-media`、`jianwei-delivery`（删除后逐一确认源码目录与卷仍在；新项目仍挂载原六个 external 卷）。
6. 最终极空间 Compose 列表中见微仅剩 `jianwei` 一个项目（6/6 运行中）。


## 3. LifeOS 改动（`sata12-15193404196/A-创意&软件系统/LifeOS系统/LifeOS_App`）

- 新增 `apps/web/src/jianwei.ts`：见微工作台 URL 规范化、统一内容目录路径常量/helper。
- 新增 `apps/web/src/views/JianweiView.vue`：「卷四 · 见微」板块：
  - 见微工作台入口：新窗口打开 / LifeOS 内嵌 iframe（可重载、收起）；默认同源路径 `/jianwei/`（由 LifeOS nginx 反代到见微 desk，见 §4），同源不可用时自动回退到本机转发地址 `http://127.0.0.1:18765/` 并提示；可页面内修改并保存到 `localStorage`（键 `lifeos.jianwei.url.v2`）；
  - 提供「检测连接」与挂载时自动探测（`/jianwei/health`），展示连通性提示；
  - 展示每日制作流程摘要与统一内容目录（`抖音原料Data` / `见微Vlog` / `LifeOS`）及旧路径迁移说明。
- `apps/web/src/router/index.ts`：新增 `/jianwei` 路由（需登录）。
- `apps/web/src/components/AppShell.vue`：导航新增「卷四 · 见微」→「见微创作」。
- `apps/web/src/styles/app.css`：新增见微页面水墨样式（印章、iframe 容器、路径卡片、移动端适配）。
- `infrastructure/compose/nginx.conf`：CSP 增加 `frame-src 'self' http://127.0.0.1:* http://localhost:*;`（允许内嵌本机转发的工作台；`frame-ancestors 'none'` 保持不变）。
- `.env.example`：记录 `VITE_JIANWEI_URL` 与统一内容目录说明。
- 新增 `tests/unit/jianwei-integration.test.ts`：URL 规范化/回退与统一内容目录单测。
- 未改动 LifeOS 后端 API、数据库、权限模型、导出逻辑与现有页面功能；LifeOS 不代理见微请求、不读取见微密钥/数据库。

**LifeOS 部署：已执行（2026-12-23，Owner 批准后）**：重新构建三镜像并重启 `lifeos-local`；新前端资源 `index-CaYVpwgt.js` 已包含「卷四 · 见微」，响应头已含 `frame-src 'self' http://127.0.0.1:* http://localhost:*`，`/api/v1/health/ready` 200，容器 healthy。


## 4. 见微工作台同源反向代理（2026-12-23 17:35 修复「无法访问见微工作台」）

**现象与根因：** 旧版「见微创作」默认把 iframe/新窗口指向 `http://127.0.0.1:18765/`（需 SSH 本机转发）；见微 `desk` 只监听 NAS 回环 `127.0.0.1:8765`。在极空间客户端打开 LifeOS 时，浏览器/内嵌窗口的 `127.0.0.1:18765` 没有转发监听，因此内嵌区域空白、点击打开也无法访问。

**修复方案（LifeOS 同源反代）：**
- `infrastructure/compose/nginx.conf` 新增 `location = /jianwei`（`absolute_redirect off`，301 到相对 `/jianwei/`）与 `location /jianwei/`：
  - 使用 `resolver 127.0.0.11` + 变量 `proxy_pass $jianwei_desk`（`http://desk:8765`），避免见微未启动时 nginx 启动失败；`rewrite ^/jianwei/(.*)$ /$1 break` 去前缀；
  - `sub_filter`（`application/javascript text/css`，HTML 默认纳入）把见微前端的根绝对路径改写为 `/jianwei/` 子路径：`/ui.js`、`/vault.js`、`/enhance.js`、`/vault.css`、`/state`、`/action`、`/media/`、`/archive/`、`/vault/`；
  - `proxy_redirect ~^/(.*)$ $scheme://$http_host/jianwei/$1` 修正上游 `Location: /` 重定向，保留浏览器访问的宿主与端口（18080）；
  - 该 location 单独声明 `add_header X-Content-Type-Options "nosniff" always`，避免继承 server 级 `X-Frame-Options: DENY` / `frame-ancestors 'none'`，从而允许同源 iframe 内嵌；上游自身 CSP（`frame-ancestors 'self' ...`）与 Basic 认证 `WWW-Authenticate` 原样透传。
- 前端 `apps/web/src/jianwei.ts`：`DEFAULT_JIANWEI_URL = '/jianwei/'`；新增相对路径校验/规范化与 `isValidJianweiUrlInput`；存储键升级为 `lifeos.jianwei.url.v2`（忽略旧默认值）。
- `apps/web/src/views/JianweiView.vue`：支持同源路径或 http(s) 地址；进入页面自动探测 `/jianwei/health`，不可用时自动暂退到 `http://127.0.0.1:18765/` 并给出说明；新增「检测连接」；文案更新为同源反代并提示首次打开需输入见微管理口令（Basic 认证一次）。

**NAS 部署变更（`nvme11-15193404196/工作空间/Docker/LifeOSDeploy`）：**
- `docker-compose.yml`：`web` 加入外部网络 `jianwei`（`name: jianwei_default`，即见微 `jianwei` 项目的默认网络），可经 Docker DNS 访问 `desk:8765`；`web` 新增两个只读绑定挂载：
  - `/tmp/zfsv3/nvme11/15193404196/data/工作空间/Docker/LifeOSDeploy/web/site` → `/usr/share/nginx/html`
  - `/tmp/zfsv3/nvme11/15193404196/data/工作空间/Docker/LifeOSDeploy/web/nginx.conf` → `/etc/nginx/conf.d/default.conf`
- 说明：极空间 Docker 的「重新构建」只重建容器、**不重新构建镜像**；使用绑定挂载后，更新 Web 前端/nginx 配置只需将新 `web/site` 与 `web/nginx.conf` 放入部署目录，再在极空间 `lifeos` 项目执行「重新构建」或「重启」（无需重打镜像）。本轮即按此方式上线：`web/nginx.conf` 与 `web/site`（`index-C4YNDAzn.js` / `index-CuPlXthk.css`）已更新并重启 `lifeos` 项目。
- `LifeOSDeploy/README.md` 已补充同源反代与绑定挂载说明。

**实际验证（经极空间客户端本地 HTTP 代理 `http://127.0.0.1:10001` 访问 `http://192.168.3.29:18080`）：**
- `GET /api/v1/health/ready` → 200 `{"status":"ready","checks":{"process":"ok","database":"ok","storage":"ok"}}`；
- `GET /` → 新资源 `assets/index-C4YNDAzn.js`、`assets/index-CuPlXthk.css`，JS 内含 `lifeos.jianwei.url.v2` 与「同源反向代理 · 无需转发」文案；
- `GET /jianwei` → 301 `Location: /jianwei/`（相对地址，保留 18080 端口）；
- `GET /jianwei/health` → 200 `ok`（证明 web 容器已在 `jianwei_default` 网络并能解析访问 `desk:8765`）；
- `GET /jianwei/` → 401 `WWW-Authenticate: Basic realm="Jianwei"`，响应 CSP 为见微上游泳 `frame-ancestors 'self' http://127.0.0.1:* http://localhost:*`（无 `X-Frame-Options: DENY`，可同源 iframe 内嵌）；
- 登录、时间轴、未确认导出等冒烟经同一代理通过（200 / 200 / 400 `INVALID_REQUEST`）；
- 本地用 nginx 容器 + 模拟见微上游验证了 `sub_filter` 对 HTML/JS 的改写（`/jianwei/ui.js`、`/jianwei/state`、`/jianwei/media/`、`/jianwei/vault/query` 等）与 `proxy_redirect` 对 `/callback` 的改写，并验证 401 认证透传；
- `pnpm typecheck`、`pnpm lint`、`pnpm test`：单元 13 文件 / 102 项通过（新增同源地址校验与 nginx 配置断言）。

**已知限制：**
- 首次通过 `/jianwei/` 打开见微需在浏览器 Basic 认证提示中输入见微管理口令（每个浏览器一次）；该口令即原见微 `admin.sha256`/`ADMIN_PASSWORD` 对应口令。
- 见微的 ChatGPT 授权回调仍硬编码为 `http://127.0.0.1:{10000|18765|8765}/auth/callback`（`app/chatgpt.py`），经 `/jianwei/` 同源代理无法完成该 OAuth 授权；如需重新授权，应使用本机转发地址在允许端口下操作。
- Mac 本地 `lifeos-local` 与 NAS Docker 不在同一网络，其 `/jianwei/` 返回 502；页面会自动提示并回退到 `http://127.0.0.1:18765/`。在能打开极空间 LifeOS 页面（`http://192.168.3.29:18080`）的设备上无需任何转发即可使用见微。

## 5. 回滚方案

- LifeOS：代码/文档按文件还原或回退对应提交；重新构建并重启旧镜像即可；无数据库变更。
- jianwei-agent：从 `.fusion-backup-20261223/` 恢复被修改文件；Neon 容器按原配置重启。
- 内容迁移：`抖音原料Data/见微Vlog` 内容 SHA-256 已与原文件逐一核对；若需回退，可将 `抖音原料Data/见微Vlog` 移回 `nvme11-15193404196/文档空间/见微Vlog`（隐藏备份 `.见微Vlog-已迁移备份-20261223` 也保留完整 240 文件备份）。禁止使用 `--reset`/`--volumes` 等删卷命令。

## 6. 未执行项与风险

- **部署均已完成**：LifeOS 三镜像重建重启与 NAS 见微容器重建、合并均已执行（见 §2、§3）；`jianwei` 6 个容器均正常运行，已通过极空间客户端界面核实。
- `unified/docker-compose.yml` 为配置源，极空间实际运行为 `deploy/docker-compose.yml`（由极空间从导入内容写入，与 `unified` 逐字节一致）；后续修改请同步更新两者或直接在极空间 Compose配置 中维护。
- 尚未在真实浏览器中完成见微内嵌页面的登录交互（Basic 认证口令仅用户掌握；HTTP 层已通过代理验证 401/rewrite/同源 CSP；用户刷新极空间内 LifeOS 页面后输入见微口令即可）。
- 隐藏备份 `.见微Vlog-已迁移备份-20261223`（含 240 个迁移文件与一个 5 字节测试文件 `.lifeos-rename-test-73000`；ZSpaceMount 不支持删除/符号链接，测试小文件未能清掉）待通过 NAS 文件管理器确认后手动删除；旧路径 `文档空间/见微Vlog` 目前已不存在。
- 未修改见微业务逻辑，未自动发布任何内容，未触碰任何密钥/数据库/私有卷。
