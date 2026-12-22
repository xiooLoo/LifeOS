# 测试策略

**状态：** 单元测试、IAM 数据库集成测试、认证 API 集成测试、`core` 数据访问与内容 API 集成测试已建立并真实运行（2026-12-22）；WB-R1 起集成测试改在每次运行唯一创建的 `lifeos_test_*` 隔离库上执行（缺少隔离标记即中止），并新增权限策略、分页/导出、幂等/时间、readiness 与前端行为测试（见第 8 节）；Docker 部署另经人工端到端冒烟脚本验证（P4-10 历史结果，WB-R1 未重建镜像）；浏览器端到端与恢复层级仍为后续计划。

## 1. 工具与统一配置

- 测试运行器：Vitest `5.1.2`。
- 单元测试：根 `vitest.config.ts`，包含 `tests/unit/**/*.test.ts`，命令 `pnpm test`。
- 集成测试：`vitest.integration.config.ts`，包含 `tests/integration/**/*.test.ts`，命令 `pnpm test:integration`；推荐入口 `bash scripts/test/run-integration.sh`（创建唯一 `lifeos_test_<ts>_<rand>` 库、应用 0001–0006、写入 `public.lifeos_test_guard` 标记、运行结束 drop；要求目标为 `localhost:55432`）。
- 两个配置均设置 `passWithNoTests: false`，禁止以跳过或空测试掩盖缺失。
- 类型检查：`pnpm typecheck` 同时检查全部工作空间、`tests/unit`、`tests/integration`、两份 Vitest 配置与 `packages/database/src/pg.d.ts`（根 `tsconfig.core.json`）。
- 测试只使用合成数据；禁止导入真实人生档案、密钥或生产样本。
- 集成测试凭据仅从本机环境变量读取：`LIFEOS_TEST_APP_URL`（`lifeos_app` 角色）与 `LIFEOS_TEST_MIGRATOR_URL`（`lifeos_migrator` 角色）。禁止将连接串写入仓库、日志或文档。

## 2. 层级规划

| 层级 | 目标 | 状态 |
|---|---|---|
| unit | 纯领域规则、时间精度、权限策略、逻辑 key/展示映射、密码哈希/会话 token/CSRF、Cookie、限流、POSIX 存储适配器、隔离守卫、前端行为与 auth store、古历法、时间轴时区与游标 | 已建立并运行（12 文件 / 96 测试） |
| integration | 一次性 PostgreSQL 事务边界、约束、RLS、默认拒绝、列级权限；认证函数与 API 端点；`core` 数据访问、内容 API、权限策略、游标分页、快照导出、幂等/时间精度、readiness、对象级导出权限与时间轴排序 | 已建立并运行（9 文件 / 75 测试）；`vault`/`memory` 等其他 schema 待开发 |
| security | 跨空间越权、附件绕过、Prompt Injection、路径穿越、CSRF、会话撤销 | 已覆盖跨空间/默认拒绝、凭据不可直读、CSRF 与撤销、存储 key 越界与 MIME 内容嗅探；业务接口层已有 CSRF/workspace 隔离/非法载荷测试 |
| e2e | 收件箱、事件、时间轴、搜索、导出流程 | 待开发（当前由真实 HTTP 冒烟与 Vite 模块编译检查人工验证，未自动化） |
| recovery | 空白实例恢复、哈希/数量/权限校验 | 待开发 |

## 3. 单元测试覆盖

### `tests/unit/time.test.ts`

- `calendarTime`：空/空白 → `UNKNOWN`；年/月/日半开区间；闰年（2024-02-29、2000-02-29 有效；1900-02-29 无效）；不存在日期（2023-02-29、2024-04-31、月份 13/00、日 00、0000 年）；格式错误不猜测；四位 ISO 年上界（9999 溢出拒绝）。
- `validateLifeEventTime`：`UNKNOWN` 不得携带具体日期；YEAR/MONTH/DAY 边界必须规范匹配；INTERVAL 左闭右开、允许开放端点、必需 `rawText`、反向/相等/非法日期拒绝；INSTANT 时间戳格式、数值有效性、时区非空且为合法 IANA 时区。

### `tests/unit/permissions.test.ts`

- 默认拒绝：无授权 grant 的 Agent 拒绝；未知主体类型拒绝；缺失标识、空用途、非法时间拒绝。
- 主体/空间/成员/会话：任一停用、撤销、过期、主体不匹配或跨空间均拒绝。
- 资源敏感等级：`-1` 与 `4`（S4）拒绝；Owner 对自身空间资源拥有全部动作；显式匹配的 DENY 优先于 Owner。
- AI 主体（AGENT / INTEGRATION）：仅 `READ` 可能放行，CREATE/UPDATE/DELETE/EXPORT 即使有 grant 也拒绝；必须匹配资源类型、资源 ID、动作、用途与 `maxSensitivity`；S3 需要 `maxSensitivity=3` 的显式 grant；S4 永不可访问；过期/撤销 grant 无效；DENY 覆盖 ALLOW。
- 约束：当前策略只覆盖 `canAccess` 授权边界；`model-gateway` 尚无供应商实现或外传审批流程，相关策略测试待该模块实现后补充。

### `tests/unit/storage.test.ts`

- 逻辑 key：接受小写字母/数字/`-`/`_` 分段；拒绝空 key、超长（单段 128、总 512、最多 8 段）、路径穿越（`..`/`.`）、绝对路径、空段、反斜杠、NUL、空格、盘符、大写与前导标点。

### `tests/unit/ui-sensitivity.test.ts`

- S0–S4 元数据完整、标签与 tone 映射；S4 文案明确“不进入普通数据库/检索/模型上下文”。

### `tests/unit/credential.test.ts`（P4-05 新增，10 测试）

- Argon2id PHC 格式与参数校验；同一口令不同盐产生不同哈希；正确口令通过、错误口令返回 `false` 不抛异常；篡改与畸形哈希拒绝；`needsRehash`；口令长度策略（12–512）；会话 token 为 43 字符 base64url；SHA-256 哈希 64 位十六进制；CSRF 令牌由 token 哈希与会话 ID 派生且绑定；`safeEqualText` 恒定时间比较。

### `tests/unit/cookie.test.ts`（P4-05 新增，5 测试）

- Cookie 头解析（多值、数组输入、空值、近似名不误匹配）；会话 Cookie 序列化属性（`HttpOnly`、`SameSite=Strict`、`Path=/`、`Max-Age`、`Secure` 开关）；清除 Cookie（`Max-Age=0` 与过去 `Expires`）。

### `tests/unit/login-rate-limiter.test.ts`（P4-05 新增，4 测试）

- 失败计数递增、窗口过期重置、达到上限后拒绝并计算 `Retry-After` 秒数、成功后清零、容量上限与构造参数校验。

### `tests/unit/posix-storage.test.ts`（P4-06 新增，4 测试）

- `stage` → `promote` → `stat`/`open`（含 ByteRange 分片）→ `remove` 全流程，逻辑 key 映射到 `vault/` 与 `meta/`；PNG 文件头嗅探为 `image/png`；空 Buffer、超过 `maxBytes`、非 Buffer 输入被拒绝且暂存区被清理；非法 key、重复 `promote`、非法 range 被拒绝。

## 4. 集成测试覆盖（`tests/integration/`）

在一次性本机库 `lifeos_p404_dev`（`127.0.0.1:55432`，PostgreSQL 18.7）上真实执行；夹具由 `lifeos_migrator` 写入，断言在 `lifeos_app` 连接下执行。

| 用例 | 覆盖内容 |
|---|---|
| T01 | 仅 `iam` 五张表、4 个枚举、关键索引与 `updated_at` 触发器 |
| T02 | 五表 RLS 启用；`lifeos_app` 非 superuser / 非 `BYPASSRLS`；表 owner 为 `lifeos_migrator` |
| T03 | `lifeos_app` 无 DELETE、无 `workspace` INSERT；列级 UPDATE 仅限批准列 |
| T04 | 无身份上下文时五表均返回 0 行 |
| T05 | workspace 不匹配、成员撤销/停用、主体停用、workspace 停用均拒绝；非法 GUC 值 fail closed |
| T06 | workspace A/B 隔离；owner 与 Agent 的可见范围 |
| T07 | owner 创建 Agent / 成员关系 / grant、重命名空间与主体；拒绝应用角色创建 OWNER 或 DISABLED 主体、拒绝创建 workspace |
| T08 | Agent 不可写 principal / membership / grant，不可重命名空间、改角色或撤销 |
| T09 | 成员撤销立即失去访问；grant 撤销后仅只读可见（`revoked_at` 非空），应用层拒绝 |
| T10 | 唯一 ACTIVE OWNER、空字段、空 actions、敏感级别越界、非法时间、短/重复 `token_hash`、空 `ip_hash` 等约束拒绝 |
| T11 | 仅当前主体可见/操作自己的 session；跨主体拒绝；`token_hash` 不可被应用角色修改 |
| T12 | `principal.updated_at` 触发器刷新；删除被引用主体触发 RESTRICT（SQLSTATE 23001） |

### `tests/integration/auth.test.ts`（P4-05 新增，11 测试）

| 用例 | 覆盖内容 |
|---|---|
| A01 | `iam.credential` 表、索引、触发器、RLS 启用且 0 策略；5 个认证函数为 `SECURITY DEFINER`、属主 `lifeos_migrator`、`search_path=pg_catalog`；`lifeos_app` 对凭据表无任何表权限、不可执行 `bootstrap_owner`、可执行其余 4 个函数 |
| A02 | `bootstrap_owner` 原子创建 OWNER principal + workspace + membership + credential；已有 OWNER 时拒绝（`23505`）；非法输入与非法哈希（`23514`）；仅 OWNER 可持凭据（`23514`）；登录名大小写唯一（`23505`） |
| A03 | 应用角色直接 SELECT/INSERT/UPDATE/DELETE 凭据表与执行 `bootstrap_owner` 均被拒绝（`42501`） |
| A04 | 凭据查找对登录名大小写与首尾空白不敏感；未知、空白与停用 OWNER 返回空 |
| A05 | 会话解析：有效会话返回主体与过期时间；未知/非法长度、过期、撤销、主体停用均返回空 |
| A06 | 默认 workspace 与 workspace 列表：无上下文返回空；拥有空间优先；多空间时优先自有且最早创建；成员关系撤销后仅剩另一空间 |

### `tests/integration/auth-api.test.ts`（P4-05 新增，14 测试）

通过 `app.getHttpAdapter().getInstance().inject(...)` 直接调用 Fastify，不监听端口。

| 用例 | 覆盖内容 |
|---|---|
| H01 | 登录成功返回 `{ data, meta.requestId }` 与正确主体/空间/CSRF/过期时间；Cookie 属性完整；数据库仅存 token 哈希；响应体不含密码、哈希或 token |
| H02 | 错误口令与未知账号返回同形 401 且无 Cookie，不创建会话 |
| H03 | 5 种非法登录载荷（非对象、空/超长登录名、缺失/超长口令）返回 400 `INVALID_REQUEST` |
| H04 | 连续失败达到阈值返回 429 与 `Retry-After`；成功登录后计数清零 |
| H05 | 无 Cookie、畸形 Cookie、未知会话均返回 401 `UNAUTHENTICATED` |
| H06 | `/me` 返回与登录一致的会话载荷并刷新 `last_seen_at` |
| H07 | 过期、撤销会话与停用 OWNER 的会话返回 401；停用后重新登录返回 401 `INVALID_CREDENTIALS` |
| H08 | `/workspaces` 未认证 401；已认证返回工作空间列表 |
| H09 | 无会话登出 401；缺失/错误 CSRF 返回 403 `CSRF_FAILED` 且会话仍有效；正确 CSRF 返回 204、清除 Cookie、会话失效、数据库记录 `revoked_at` |
| H09b | 使用另一会话派生的 CSRF 令牌登出返回 403 |
| H10 | `/api/v1/health/live` 在新增全局前缀/过滤器后仍返回 200 |

### `tests/integration/core.test.ts`（P4-06 新增，4 测试）

在 `lifeos_p404_dev` 上以 `lifeos_app` 与 `lifeos_migrator` 真实连接执行；每个用例后清空 `core.*` 与 `iam.*`。

| 用例 | 覆盖内容 |
|---|---|
| C01 | 无身份上下文时 `core` 四表返回 0 行 / 默认拒绝（42501 路径）；跨 workspace 不可见 |
| C02 | `lifeos_app` 对 `core.entry`/`core.audit_log` 无 DELETE 权限（42501）；`core.audit_log` 不可 UPDATE/DELETE；AGENT 不能创建记录 |
| C03 | entry 创建/读取/列表过滤、幂等键冲突返回原记录、乐观锁版本递增与冲突、归档（重复归档返回 null）、软删除、审计追加 |
| C04 | document + version 创建与查询、搜索与计数；`lifeos_app` 删除 document 被拒（42501）；重复 `storage_key` 唯一冲突（23505） |

### `tests/integration/core-api.test.ts`（P4-07 新增，4 测试）

通过 `createApiApp(authOptions, { pool, storage, maxUploadBytes })` + Fastify `inject` 执行；数据与临时存储目录每例独立，用例后清空一次性库。

| 用例 | 覆盖内容 |
|---|---|
| K01 | 未认证 401；缺失 CSRF 返回 403 `CSRF_FAILED`；带 `Idempotency-Key` 创建记录幂等；`2026-03` 时间映射为 MONTH；列表与 dashboard 计数 |
| K02 | PATCH 编辑版本 1→2；过期 `version` 返回 409 `VERSION_CONFLICT`；归档；时间轴列表；DELETE 软删除；不存在记录 404；审计包含 4 种 `ENTRY_*` 动作 |
| K03 | 4 种非法载荷返回 400；通过 `x-lifeos-workspace-id` 切换第二 workspace 实现数据隔离；随机 workspace 返回 403 `WORKSPACE_FORBIDDEN` |
| K04 | 上传 txt 返回 201（MIME `text/plain; charset=utf-8`、sha256、`currentVersion=1`）；文档列表；下载响应头与字节一致；搜索命中；导出包含记录与文档；审计包含 `DOCUMENT_CREATE`/`DOCUMENT_DOWNLOAD`/`EXPORT_CREATE`；非法 base64 与 `../escape.txt` 文件名返回 400；超过 5 MiB 上限的上传返回 400 `INVALID_REQUEST`（回归：原嵌套量词正则导致 500） |

## 5. 已执行结果（2026-12-22，WB-R1.1 最新）

```text
类型检查：pnpm typecheck 通过（11 个工作空间 + tsc -p tsconfig.core.json）
lint：    pnpm lint 通过（core tsc --noUnusedLocals --noUnusedParameters + prettier 检查全部通过）
单元测试：Test Files 12 passed (12) | Tests 96 passed (96)（WB-R1.1：timeline-time 6、permissions +6、frontend-behavior +8）
集成测试：Test Files 9 passed (9) | Tests 75 passed (75)（隔离库 lifeos_test_*，结束即 drop；含新增 P07、L04、P08）
合计：     Test Files 21 passed (21) | Tests 171 passed (171)
历史（P4-06~P4-09）：单元 8 文件 / 52、集成 5 文件 / 50（在一次性库 lifeos_p404_dev 清表执行，该方式已由隔离库运行器取代）
Docker 部署：P4-10 端到端冒烟 27 项、重启幂等与持久化、重置基线通过（人工脚本，非 Vitest；WB-R1 未重建镜像）
```

环境：Node v26.15.1、pnpm 12.30.1、Vitest 5.1.2、PostgreSQL 18.7（本机一次性实例）。WB-R1.1 集成测试经 Owner 批准在隔离库运行通过（首跑 3 项失败定位 `isTimelineCursor` 旧字段判定并修复后全通过）；运行方式：

```bash
bash scripts/test/run-integration.sh
```

## 6. 待开发事项

- **凭据与登录**：已覆盖 bootstrap 创建凭据、登录/登出/me/workspaces、限流与 CSRF（P4-05）；口令修改/重置、MFA/Passkey、会话轮换与审计落库尚无接口与测试；
- **bootstrap / seed**：`iam.bootstrap_owner`、`scripts/bootstrap-owner.mjs`、`scripts/seed-demo.ts` 与一键启动脚本已实测；多主体/多空间管理接口尚无自动化测试；
- **core 与内容 API**：已覆盖约束、RLS、幂等、乐观锁、软删除、文档上传/下载、搜索、分页、导出、审计与统一权限（P4-06/P4-07/WB-R1）；文档多版本、删除/改名与下载分块尚无接口与测试；
- `vault`、`memory` 等 schema 的约束、组合外键与 RLS 测试待相应任务实现后补充；`document_version` 同空间组合外键仅有待审迁移草案（`docs/engineering/migrations/`），无对应迁移测试；
- **storage**：POSIX 适配器已有单元测试与 API 级上传/下载/含原件导出校验测试；与真实对象存储的适配器尚无；
- **permissions**：已通过 `permissions-api.test.ts` 覆盖 INBOX/DOCUMENT/EVENT/AUDIT/EXPORT/WORKSPACE 的接口级默认拒绝、ALLOW、DENY 优先、用途/动作/敏感上限、撤销与过期；`MEMORY` 资源类型待 `memory` schema 实现后补充；
- **model-gateway**：供应商调用、预算/超时、取消、S2/S3 审批与 S4 阻断尚未实现，不得标记为已覆盖；
- **apps/worker**：任务处理器与测试待实现；**apps/web**：浏览器端到端自动化测试待建立（当前由模块编译检查、HTTP 冒烟与 Docker 部署冒烟脚本人工验证）；**Docker/部署**：尚无自动化集成到 CI 的镜像构建与部署测试。

## 7. 编写约定

- 仅使用 `vitest` 的 `describe` / `it` / `expect`，无需全局注入。
- 不写 `skip`、`todo` 或 `passWithNoTests` 掩盖缺失；未运行必须在报告中写“未运行”。
- 单元测试不得连接数据库；集成测试仅可连接已批准的本地开发实例，且每例前后清理合成夹具。
- 涉及 NestJS 装饰器的集成测试由 `vitest.integration.config.ts` 的 `esbuild.tsconfigRaw.experimentalDecorators` 编译；不需要装饰器的测试不额外改动。
- API 集成测试使用 `createApiApp(authOptions, coreOptions?)` + Fastify `inject`，不得监听端口或连接外部网络；清理必须经 `resetTestDatabase`（校验 `lifeos_test_guard` 标记后才执行），运行器结束即 drop 隔离库，不得连接 `lifeos_p404_dev` 或 Docker 库清表；文档上传使用 `mkdtemp` 临时存储目录并在 `afterAll` 清理。
- 错误断言应校验 PostgreSQL SQLSTATE；一个事务内不得连续执行多个预期失败语句（会进入 aborted 状态）。
- 测试类型通过 `tsconfig.core.json` 检查；禁止无说明的 `any`。

## 8. WB-R1 新增测试覆盖（REVIEW-P4-01）

### 8.1 隔离与守卫

- `scripts/test/run-integration.mjs`：只接受 `localhost:55432`；每次新建唯一 `lifeos_test_<ts>_<rand>` 库，应用正式迁移 0001–0006 后写入 `public.lifeos_test_guard` 标记；结束后 drop（`LIFEOS_TEST_KEEP_DB=1` 时保留供调试，结束后需手动清理）；绝不读取或连接 `lifeos_p404_dev`/Docker 库。
- `tests/integration/helpers/test-db-guard.ts`：`resetTestDatabase` 在任何 DELETE 前调用 `assertIsolatedTestDatabase`（库名前缀 `lifeos_test_`、guard 行存在、必要角色）；缺失即抛 `UnsafeTestDatabaseError`。
- `tests/unit/test-db-guard.test.ts`（6）：标记缺失/库名不符/角色不符拒绝，模拟连接误指演示库时零写入（断言未执行 SQL），合法隔离库放行。

### 8.2 单元测试（新增 2 文件 / 18 测试）

- `tests/unit/frontend-behavior.test.ts`（14）：`createRequestGate` 乱序完成只接受最新、切空间旧票据失效；`createIdempotencyScope` 同载荷复用键、载荷变化换键、响应丢失重试同键、结算后换键、409 后换键；`entryDateForInput`/`buildEntryEditPayload` 对 YEAR/MONTH/DAY/UNKNOWN/INSTANT/INTERVAL 往返与仅改标题保留结构化时间（并验证 7 种非法时间被解析器拒绝）；`needsSensitivityConfirm` 与 `decideLogoutFailure`；`almanac` 中文数字/序数日期与 12 个月的节气。
- `tests/unit/auth-store.test.ts`（4）：退出成功清除会话并返回成功消息；500/网络错误保留会话且不宣称撤销；401 清除本地会话并给出失效提示。

### 8.3 集成测试（新增 4 文件 / 22 测试）

| 文件 | 用例 | 覆盖内容 |
|---|---|---|
| `permissions-api.test.ts` | P01–P06（6） | 无 grant 默认拒绝（列表/详情/写/下载/搜索/统计/审计/导出）；显式 ALLOW 按对象与敏感上限；非 Owner 仅 READ，UPDATE/EXPORT 仍拒；DENY 优先；用途/资源类型/动作不匹配拒绝；grant 撤销/过期、成员撤销 403、会话撤销 401；WORKSPACE READ 审计授权；非 Owner 下载审计 RLS fail-closed 403（Owner 200） |
| `pagination-export.test.ts` | L01–L03（3） | 0/100/101/200/201/500/501/1001 条记录、资料、归档时间轴、搜索双流在相同微秒时间戳下分页无漏无重、总数正确；时间轴按事件时间 `start_date` 排序；非法/错类型/错关键词游标 400 `INVALID_CURSOR` |
| `pagination-export.test.ts` | E01–E04（4） | 501 条元数据导出完整性清单与校验和；含原件导出校验、篡改/缺失原件 500 `EXPORT_FAILED` 且无返回数据、不写审计；元数据导出不受原件缺失影响；空空间导出；0..1001 边界数量导出计数与文件数一致 |
| `idempotency-time.test.ts` | R01–R06（6） | 同键同载荷重放同记录、同键不同载荷 409、删除后重放不复活且新键可建、空间隔离；INSTANT/INTERVAL 保存与仅改标题保留；非法结构化时间 400 且无写入 |
| `health.test.ts` | H01–H03（3） | live/ready 正常 200；数据库断开 503（`database:'unavailable'`）；存储目录不可用或未配置 503（`storage:'unavailable'`），live 不受影响 |

### 8.4 未运行测试

- 浏览器端到端/视觉回归（已重建部署 `local-dev`，无自动化浏览器 E2E，待 Owner 浏览复验）；
- 迁移草案预检/迁移/回滚（草案未审阅，未对任何库执行）；
- Excel/归档/ZIP、备份恢复、Worker Job/Outbox、AI 网关相关测试（待后续轮次实现）。


## 9. WB-R1.1 新增测试（REVIEW-P4-02）

- `tests/unit/timeline-time.test.ts`（6）：固定时区 Asia/Shanghai 跨年显示/分组（2025-12-31T16:30Z→2026）、同日不同时刻、YEAR/DAY/INTERVAL/UNKNOWN 分组、元数据时间格式、时间轴游标（有/无排序戳）往返与旧式非法戳拒绝。
- `tests/unit/permissions.test.ts`（+3）：对象级 DENY EXPORT、DENY READ、工作空间 DENY EXPORT。
- `tests/unit/frontend-behavior.test.ts`（+6）：六种精度 `rawText` 仅改标题保留；修改日期修复原文；UNKNOWN/结构化显式清空；导出下载门禁 A→B→A、退出/会话替换、空会话。
- `tests/integration/permissions-api.test.ts` P07（已运行通过）：INBOX/EVENT/DOCUMENT × READ-only/EXPORT-only DENY、工作空间 DENY、被拒原件文件已删除仍导出成功且对象不进入任何格式/清单/计数；P08（18:42 已运行通过）：ALLOW/DENY 冲突、过期/撤销 DENY、过期/撤销 WORKSPACE DENY 与撤销后原件导出。
- `tests/integration/pagination-export.test.ts` L04（已运行通过）：跨年 INSTANT、同日不同时刻、同时间戳、DAY/INSTANT 混排、开放区间与 UNKNOWN 置后、limit=2 多页无漏无重。
