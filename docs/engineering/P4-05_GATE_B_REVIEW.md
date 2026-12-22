# P4-05 Gate B 审阅包

**状态：** Gate B 已按 Owner 授权范围记录批准（2026-12-22）；M1/M2 已在本机一次性实例执行
**任务：** P4-05 — 身份凭据、会话与认证 API 内核
**前置授权：** `P4-05_AUTHORIZATION.md`（Gate A：Owner 指示继续 P4-05、按方案 A）
**审阅对象：**
- `packages/database/migrations/0003_iam_credential.sql`（`P4-05-M1`）
- `packages/database/migrations/0004_iam_auth_functions.sql`（`P4-05-M2`）
- `packages/database/src/credential.ts`、`packages/database/src/auth-repository.ts`
- `apps/api/src/auth/*`（认证 API）

## 1. 批准时校验和（SHA-256）

| 迁移批次 | 文件 | SHA-256 |
|---|---|---|
| P4-05-M1 | `packages/database/migrations/0003_iam_credential.sql` | `b388c80228b32e813c2667f8c19964a293a95b151506e5f1a458f31c00dc7348` |
| P4-05-M2 | `packages/database/migrations/0004_iam_auth_functions.sql` | `e7555c7c947b2933c4a690b8fe7be5b6446a6b65c05b8fffc7f78c2e1b6b3029` |

审批后未修改两份 SQL。

## 2. 迁移范围

### 2.1 P4-05-M1：`iam.credential`

| 项目 | 设计 |
|---|---|
| 主键 | `principal_id uuid PRIMARY KEY`（一主体一凭据），FK → `iam.principal(id) ON DELETE RESTRICT` |
| 登录名 | `login_name text`，去除首尾空白、长度 1–100、唯一索引 `credential_login_name_lower_unique` 基于 `lower(login_name)` |
| 密码哈希 | `password_hash text`，CHECK 强制匹配 `^\$argon2id\$v=19\$m=...,t=...,p=...\$salt\$tag$`（Argon2id v19 PHC；salt/tag 标准 base64 无填充） |
| 时间戳 | `created_at` / `updated_at`（触发 `credential_touch_updated_at` 复用 `iam.touch_updated_at()`）/ `password_updated_at`，顺序约束 |
| 主体约束 | 触发器 `credential_require_owner` 调用 `iam.enforce_owner_credential()`：仅 OWNER 主体可拥有凭据；非 OWNER 插入/更新触发 `check_violation` |
| RLS | 启用 RLS、**不设任何 policy**（默认拒绝）；对 `PUBLIC` 与 `lifeos_app` 撤销全部表权限 |

### 2.2 P4-05-M2：认证辅助函数

全部为 `SECURITY DEFINER`（所有者 `lifeos_migrator`），`SET search_path = pg_catalog`，对象引用全部 schema 限定：

| 函数 | 返回 | EXECUTE 授予 | 说明 |
|---|---|---|---|
| `iam.lookup_owner_credential(p_login_name text)` | `(principal_id, password_hash)` | `lifeos_app` | 按大小写不敏感、trim 后登录名查找 ACTIVE OWNER 凭据；无匹配返回 0 行 |
| `iam.resolve_session(p_token_hash text)` | `(session_id, principal_id, expires_at, principal_type, display_name)` | `lifeos_app` | 仅匹配 64 字符哈希、未撤销、未过期且主体 ACTIVE 的会话 |
| `iam.current_default_workspace_id()` | `uuid` | `lifeos_app` | 基于 `iam.current_principal_id()`：优先本人拥有的 ACTIVE workspace，其次最早创建；无上下文/无成员返回 NULL |
| `iam.list_current_workspaces()` | `(workspace_id, name, workspace_type, role, is_owner)` | `lifeos_app` | 基于 `iam.current_principal_id()` 的 ACTIVE 成员关系列表 |
| `iam.bootstrap_owner(login, hash, display_name, workspace_name, workspace_type default 'PERSONAL')` | `(principal_id, workspace_id)` | **仅 `lifeos_migrator`**（`PUBLIC`/`lifeos_app` 均无权限） | 原子创建单一 OWNER、默认 workspace、OWNER 成员关系与凭据；已有任意 OWNER 时抛 `unique_violation`；输入不合法/哈希格式错误抛 `check_violation` |

`PUBLIC` 对以上 5 个函数的 EXECUTE 全部撤销；`lifeos_app` 仅获得前 4 个。

## 3. 密码学与会话设计（无新增依赖）

- 使用 Node 26 内置 `node:crypto` 的 `argon2`（异步）实现 Argon2id；默认参数 `m=19456 KiB, t=2, p=1, tagLength=32`，随机 16 字节 salt；输出 PHC 字符串。
- `verifyPassword` 严格解析 PHC 参数（内存/迭代/并行度/tag 均设上下界），使用 `timingSafeEqual` 比较，格式错误返回 `false` 不抛异常；`needsRehash` 检测低于默认基线参数的哈希。
- 密码策略：bootstrap 创建时要求 12–512 字符；API 登录验证不套用创建策略（兼容后续策略变更），但拒绝超长输入。
- 会话 token：`randomBytes(32).toString('base64url')`（43 字符、256 bit）；数据库仅存 `sha256(token)` 十六进制（64 字符）。
- CSRF：`HMAC-SHA256(key = tokenHash, data = "lifeos-csrf:v1:<sessionId>")` base64url；仅服务端与持有 HttpOnly Cookie 的同源客户端可知；`X-CSRF-Token` 头以恒定时间比较。

## 4. API 设计

| 方法与路径 | 认证 | 行为 |
|---|---|---|
| `POST /api/v1/auth/login` | 否 | 校验 JSON `{ loginName, password }`；限流；查凭据（未知账号也执行哑哈希校验）；验证后创建会话；返回 `{ data: { principal, workspace, csrfToken, expiresAt }, meta }` 并设置 `lifeos_session` Cookie |
| `POST /api/v1/auth/logout` | Cookie + `X-CSRF-Token` | 校验 CSRF；撤销会话；清除 Cookie；204 |
| `GET /api/v1/me` | Cookie | 解析会话（不存在/过期/撤销/主体停用 → 401）；刷新 `last_seen_at`；返回当前主体、默认 workspace、CSRF 令牌、过期时间 |
| `GET /api/v1/workspaces` | Cookie | 返回当前主体 ACTIVE 工作空间列表 |

- Cookie：`lifeos_session=<token>; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=<ttl>`；默认 TTL 12 小时（`LIFEOS_SESSION_TTL_SECONDS` 可调）；登出与失败响应不泄露 token。
- 限流：内存滑动窗口，按规范化登录名计数；默认 15 分钟 5 次失败，达到阈值后 429 + `Retry-After`；成功登录清零。仅单进程有效，属 V0.1 可接受边界（已记录）。
- 错误信封：`{ error: { code, message, requestId, details? } }`；登录失败统一 `INVALID_CREDENTIALS`（不区分账号是否存在）；未登录 `UNAUTHENTICATED`；CSRF 失败 `CSRF_FAILED`；参数错误 `INVALID_REQUEST`；限流 `RATE_LIMITED`。
- 配置：`LIFEOS_API_DATABASE_URL`（`lifeos_app` 角色连接串，仅本机环境变量）、`LIFEOS_SESSION_TTL_SECONDS`、`LIFEOS_LOGIN_MAX_ATTEMPTS`、`LIFEOS_LOGIN_WINDOW_SECONDS`、`LIFEOS_COOKIE_SECURE`（默认 `true`）。

## 5. 测试计划

### 单元测试（`tests/unit/credential.test.ts`、`tests/unit/cookie.test.ts`）

- 密码哈希 PHC 格式、正确/错误密码、篡改哈希、畸形 PHC 返回 false、密码策略边界、`needsRehash`；
- 会话 token 长度/字符集/随机性、哈希长度与确定性、CSRF 派生与密钥绑定；
- Cookie 解析与序列化属性（HttpOnly/Secure/SameSite/Path/Max-Age/清除）。

### 数据库集成测试（`tests/integration/auth.test.ts`）

| 用例 | 覆盖 |
|---|---|
| A01 | `iam.credential` 表/索引/触发器/RLS 状态；`lifeos_app` 无表级权限；函数 EXECUTE 权限边界（不能执行 `bootstrap_owner`） |
| A02 | `bootstrap_owner` 原子创建 OWNER/workspace/membership/credential；重复调用被拒绝；非法输入与哈希拒绝；为 AGENT 写凭据被触发器拒绝；登录名大小写唯一 |
| A03 | 应用角色直接 SELECT/INSERT/UPDATE/DELETE `iam.credential` 全部 `42501`；查询 `bootstrap_owner` 权限拒绝 |
| A04 | `lookup_owner_credential` 大小写不敏感、错误登录名返回空、停用 OWNER 返回空 |
| A05 | `resolve_session`：有效会话命中；错误哈希/空值/过期/撤销/主体停用均返回空 |
| A06 | `current_default_workspace_id` 与 `list_current_workspaces`：无上下文返回空；单 workspace；多个时默认优先本人所有且最早创建；停用/撤销成员不返回 |

### API 集成测试（`tests/integration/auth-api.test.ts`）

使用 Fastify `inject`（不监听端口），`LIFEOS_TEST_APP_URL` 连接本机应用角色：

| 用例 | 覆盖 |
|---|---|
| H01–H04 | 登录成功响应结构、Cookie 属性、DB 仅存 token 哈希、响应不含明文密码/哈希/token |
| H05–H07 | 错误密码/未知账号 401 同形、参数校验 400、失败限流 429 + `Retry-After` |
| H08–H11 | `/me` 无 Cookie/无效 Cookie/过期会话/撤销会话/停用主体 → 401；有效会话 200 且刷新 `last_seen_at`；`/workspaces` 列表 |
| H12–H15 | 登出无 Cookie 401；缺/错 CSRF 403 且会话仍有效；正确 CSRF 204 并清除 Cookie；登出后 `/me` 401、DB `revoked_at` 非空 |
| H16 | 既有健康检查端点未回归（`/api/v1/health/live`） |

## 6. 回滚与恢复

- 仅限一次性本机库；回滚方式为在 `lifeos_p404_dev` 中删除新增对象（`DROP TABLE iam.credential`、`DROP FUNCTION ...`）或删除 `$HOME/.cache/lifeos/pg-p404` 后重建。
- 不涉及任何 NAS/生产/共享数据库；不修改 0001/0002 已批准文件。

## 7. 待 Owner 确认事项（不阻塞执行）

Owner 已授权范围内决策由 Agent 自主控制，以下为记录项而非阻塞项：

1. 凭据表沿用 Owner-only 登录，非 OWNER 主体写凭据由触发器拒绝；
2. 会话 TTL 默认 12 小时，未实现轮换；限流为单进程内存实现；
3. 密码修改/重置、审计日志、登录历史、MFA 留待后续任务；
4. 认证 API 仅实现契约中的 4 个端点；Web 登录界面与受保护业务路由未在本次范围。
