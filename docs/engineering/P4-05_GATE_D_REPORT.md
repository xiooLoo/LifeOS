# P4-05 Gate D 交付与验收报告

**状态：** 已提交，待 Owner 确认（Gate D）
**日期：** 2026-12-22
**任务：** P4-05 — 身份凭据、会话与认证 API 内核
**授权依据：** `P4-05_AUTHORIZATION.md`（Owner 2026-12-22 指示继续 P4-05、按方案 A；Gate B 审阅包见 `P4-05_GATE_B_REVIEW.md`）
**环境方案：** 方案 A — 复用本机原生 PostgreSQL 18.7 一次性实例 `lifeos_p404_dev @ 127.0.0.1:55432`

> 结论先行：P4-05 的凭据迁移 M1/M2 已在本机一次性实例成功执行（校验和与 Gate B 记录一致）；Owner 初始化（`iam.bootstrap_owner` + CLI）、Argon2id 哈希、会话/CSRF、认证 API 四个端点与错误信封、限流均已落地；单元测试 `7 文件 / 48 测试`、集成测试 `3 文件 / 42 测试` 全部真实通过，全工作空间类型检查通过。未新增 npm 依赖与工作空间，未执行 Build、部署、Docker/NAS 服务操作或 Git commit/push。

## 1. 验证结果总览

| 验证项 | 命令 / 环境 | 结果 |
|---|---|---|
| 全工作空间类型检查 | `bash scripts/devbridge/devbridge.sh check` | **通过**（exit 0；11 个工作空间 + 测试配置） |
| 单元测试 | `bash scripts/devbridge/devbridge.sh test` | **通过**：`Test Files 7 passed (7)` / `Tests 48 passed (48)` |
| 集成测试 | `vitest run --config vitest.integration.config.ts`（本机测试库凭据） | **通过**：`Test Files 3 passed (3)` / `Tests 42 passed (42)` |
| 迁移 M1 | `psql "$LIFEOS_TEST_MIGRATOR_URL" -v ON_ERROR_STOP=1 -f packages/database/migrations/0003_iam_credential.sql` | **成功**（exit 0，COMMIT） |
| 迁移 M2 | 同上 `0004_iam_auth_functions.sql` | **成功**（exit 0，COMMIT） |
| Bootstrap CLI | 在 runtime 执行 `node scripts/bootstrap-owner.mjs`（合成口令） | **成功**：输出 principal/workspace ID，不输出口令或哈希；短口令以明文规则拒绝（exit 1） |
| 本地实例 | `pg_isready -h 127.0.0.1 -p 55432` | `accepting connections` |
| 构建产物 | `find apps packages -name dist -o -name coverage ...` | 无 `dist` / coverage |

环境：Node `26.15.1`、pnpm `12.30.1`、TypeScript `6.0.3`、Vitest `5.1.2`、PostgreSQL `18.7`。

## 2. 审批与执行链

| 阶段 | 内容 | 记录 |
|---|---|---|
| Gate A | 范围与方案 A | Owner 2026-12-22 指示「继续 P4-05，按方案 A 走」 |
| Gate B | `P4-05-M1` / `P4-05-M2` 与 API 设计 | 记录于 `P4-05_GATE_B_REVIEW.md`；SQL 校验和冻结 |
| Gate C | 在本机一次性实例执行迁移与测试 | 2026-12-22 完成，证据见本报告 |
| Gate D | 验收结论 | 待 Owner 确认 |

## 3. 迁移与数据库对象

### 3.1 校验和（与 Gate B 一致，审批后未修改）

| 批次 | 文件 | SHA-256 |
|---|---|---|
| P4-05-M1 | `packages/database/migrations/0003_iam_credential.sql` | `b388c80228b32e813c2667f8c19964a293a95b151506e5f1a458f31c00dc7348` |
| P4-05-M2 | `packages/database/migrations/0004_iam_auth_functions.sql` | `e7555c7c947b2933c4a690b8fe7be5b6446a6b65c05b8fffc7f78c2e1b6b3029` |

### 3.2 实际对象状态（`lifeos_p404_dev`）

- `iam` 表：6 张（`principal`、`workspace`、`membership`、`grant`、`session`、`credential`）；枚举 4 个；RLS 策略 14 条（`credential` 启用 RLS 且 0 条策略）。
- `iam.credential`：主键 `(principal_id)`；唯一索引 `credential_login_name_lower_unique`（`lower(login_name)`）；触发器 `credential_require_owner`（仅 OWNER 可持有凭据）与 `credential_touch_updated_at`。
- `iam` 函数 13 个，其中 `SECURITY DEFINER` 9 个（P4-04 的 3 个辅助函数 + P4-05 新增 6 个：5 个认证/初始化函数与 1 个凭据触发器函数）；新增 5 个认证函数均为 `search_path=pg_catalog`。
- 函数 ACL 实测：`bootstrap_owner` 仅 `lifeos_migrator` 可执行；`lookup_owner_credential`、`resolve_session`、`current_default_workspace_id`、`list_current_workspaces` 额外授予 `lifeos_app`。
- `lifeos_app` 对 `iam.credential` 的 SELECT/INSERT/UPDATE/DELETE 均为 `false`。

## 4. 实现内容

### 4.1 密码学与会话（`packages/database/src/credential.ts`）

- 使用 Node 26 内置 `node:crypto` 的 Argon2id（无新增 npm 依赖）；默认参数 `m=19456 KiB, t=2, p=1, tagLength=32`、16 字节随机 salt；输出 PHC 格式 `$argon2id$v=19$m=...,t=...,p=...$salt$tag`。
- `verifyPassword` 严格解析 PHC 与参数边界，使用 `timingSafeEqual`；畸形/篡改哈希返回 `false`。
- 密码策略：12–512 字符；`needsRehash` 识别低于默认基线的哈希。
- 会话：32 字节随机 token（base64url，43 字符）；库中仅存 SHA-256 hex（64 字符）。
- CSRF：`HMAC-SHA256(key = tokenHash, data = "lifeos-csrf:v1:<sessionId>")`，绑定会话与会话 ID。

### 4.2 认证数据访问与初始化

- `packages/database/src/auth-repository.ts`：`lookupOwnerCredential`、`resolveSession`、`getCurrentDefaultWorkspaceId`、`listCurrentWorkspaces`、`bootstrapOwner`。
- `packages/database/src/iam-repository.ts`：修复时间戳边界——撤销与 `last_seen_at` 更新使用 `greatest($n, created_at)`。原因：JavaScript `Date` 毫秒精度截断可能早于 PostgreSQL 事务 `now()` 微秒值，触发 `session_last_seen_after_created` 等 CHECK；此修复保证“即时撤销/触达”在极端同毫秒场景下仍满足约束（发现于 T11 集成测试回归）。
- Drizzle schema `packages/database/src/schema/iam.ts` 新增 `credential` 表定义并同步注释。
- `scripts/bootstrap-owner.mjs`：在 runtime 运行的一次性初始化 CLI；从环境读取 `LIFEOS_BOOTSTRAP_DATABASE_URL`（migrator 角色）、`LIFEOS_OWNER_LOGIN`、`LIFEOS_OWNER_PASSWORD`（建议用 `read -s` 提供）与可选显示名/工作空间名；校验口令策略、调用 `iam.bootstrap_owner`；不打印口令或哈希。

### 4.3 认证 API（`apps/api/src/auth/*`、`apps/api/src/common/api-response.ts`）

| 端点 | 行为 |
|---|---|
| `POST /api/v1/auth/login` | 校验 `{ loginName, password }`；限流；未知账号执行哑哈希校验；创建会话；返回 `{ principal, workspace, csrfToken, expiresAt }` 并设置 `lifeos_session` Cookie（`HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age`） |
| `POST /api/v1/auth/logout` | 需会话 Cookie + `X-CSRF-Token`；恒定时间比较；撤销会话并清除 Cookie；204 |
| `GET /api/v1/me` | 会话 Cookie 认证；返回当前主体、默认 workspace、CSRF 令牌、过期时间；刷新 `last_seen_at` |
| `GET /api/v1/workspaces` | 返回当前主体 ACTIVE 工作空间列表 |

- 登录失败统一 401 `INVALID_CREDENTIALS`（不区分账号存在性）；限流 429 `RATE_LIMITED` + `Retry-After`；CSRF 失败 403 `CSRF_FAILED`；未认证 401 `UNAUTHENTICATED`；参数错误 400 `INVALID_REQUEST`。
- 统一错误信封 `{ error: { code, message, requestId, details? } }`；全局异常过滤器将未预期错误统一为 500 `INTERNAL_ERROR`，不泄露堆栈或内部信息。
- 配置通过环境变量读取：`LIFEOS_API_DATABASE_URL`（`lifeos_app` 角色，未提供则启动失败）、`LIFEOS_SESSION_TTL_SECONDS`（默认 43200）、`LIFEOS_LOGIN_MAX_ATTEMPTS`（默认 5）、`LIFEOS_LOGIN_WINDOW_SECONDS`（默认 900）、`LIFEOS_COOKIE_SECURE`（默认 `true`）。
- `apps/api/tsconfig.json` 将 `rootDir` 调整为仓库根以允许跨工作空间源码导入（`noEmit` 下仅用于类型检查）；`tsconfig.core.json` 启用 `experimentalDecorators`；`vitest.integration.config.ts` 配置 esbuild 旧式装饰器以加载 Nest 控制器。后续若引入 API 构建流水线，需改为项目引用或构建产物并重新审阅。

## 5. 测试执行结果

### 5.1 单元测试（7 文件 / 48 测试，全部通过）

| 文件 | 测试数 | 覆盖 |
|---|---:|---|
| `tests/unit/credential.test.ts` | 10 | PHC 格式与默认参数、正确/错误口令、随机盐、篡改/畸形哈希、`needsRehash`、口令策略、token 形状与哈希、CSRF 派生、恒定时间比较 |
| `tests/unit/cookie.test.ts` | 5 | Cookie 解析（多值/数组/缺失/空值/相似名）、序列化属性、`Secure` 开关与自定义名称、清除属性 |
| `tests/unit/login-rate-limiter.test.ts` | 4 | 连续失败锁定与 `retryAfter`、窗口过期恢复、成功后重置、非法构造参数 |
| `tests/unit/time.test.ts` | 10 | 既有时间精度规则（无回归） |
| `tests/unit/permissions.test.ts` | 13 | 既有默认拒绝/敏感等级策略（无回归） |
| `tests/unit/storage.test.ts` | 4 | 既有 key 校验（无回归） |
| `tests/unit/ui-sensitivity.test.ts` | 2 | 既有敏感等级元数据（无回归） |

### 5.2 集成测试（3 文件 / 42 测试，全部通过）

| 文件 | 测试数 | 覆盖 |
|---|---:|---|
| `tests/integration/auth.test.ts` | 11 | A01 凭据表/触发器/RLS/函数安全属性与权限边界；A02 bootstrap 原子创建、重复拒绝、非法输入、OWNER-only、哈希格式、大小写唯一、`updated_at` 触发器；A03 应用角色直接访问全部 `42501`；A04 凭据查询大小写/停用；A05 会话解析有效/未知/畸形/过期/撤销/停用；A06 默认 workspace 与列表（无上下文、单/多空间、撤销后） |
| `tests/integration/auth-api.test.ts` | 14 | H01 登录成功与 Cookie 属性、DB 仅存哈希、响应不泄露；H02 错误口令与未知账号同形 401；H03 参数校验 400；H04 限流 429 与成功重置；H05 未认证/畸形/未知 Cookie；H06 `/me` 返回一致并刷新 `last_seen_at`；H07 过期/撤销/主体停用；H08 `/workspaces`；H09 登出 CSRF 边界与撤销；H09b CSRF 会话绑定；H10 健康检查无回归 |
| `tests/integration/iam.test.ts` | 17 | P4-04 既有用例；更新为 6 张 IAM 表与 6 张表启用 RLS（新增 `credential`） |

### 5.3 既有测试调整说明

- `iam.test.ts`：T01 表清单新增 `credential`、T02 RLS 表数量 5 → 6、`beforeEach` 的 `truncate` 列表加入 `iam.credential`。其余断言未变。

## 6. 文件变更清单（P4-05）

**新增（21）**

- 文档：`docs/engineering/P4-05_AUTHORIZATION.md`、`P4-05_GATE_B_REVIEW.md`、`P4-05_GATE_D_REPORT.md`
- 迁移：`packages/database/migrations/0003_iam_credential.sql`、`0004_iam_auth_functions.sql`
- 数据库层：`packages/database/src/credential.ts`、`packages/database/src/auth-repository.ts`
- 脚本：`scripts/bootstrap-owner.mjs`
- API：`apps/api/src/app.ts`、`apps/api/src/common/api-response.ts`、`apps/api/src/auth/{auth.config,auth.service,auth.controller,auth.module,cookie,login-rate-limiter}.ts`
- 测试：`tests/unit/{credential,cookie,login-rate-limiter}.test.ts`、`tests/integration/{auth,auth-api}.test.ts`

**修改（P4-05 相关）**

- `packages/contracts/src/index.ts`（认证响应类型）
- `packages/database/src/schema/iam.ts`（`credential` 表）
- `packages/database/src/iam-repository.ts`（时间戳 `greatest` 修复）
- `packages/database/migrations/README.md`
- `apps/api/package.json`（新增工作空间依赖 `@lifeos/contracts`、`@lifeos/database` 与已有基线 `pg`；无新外部包）
- `apps/api/tsconfig.json`、`apps/api/src/app.module.ts`、`apps/api/src/main.ts`
- `tsconfig.core.json`、`vitest.integration.config.ts`
- `pnpm-lock.yaml`（仅 API importer 登记 workspace 链接与 `pg`；无新版本包）
- 文档：`P4-04_AUTHORIZATION.md`（Gate D 验收记录）、`PHASE4_TASKS.md`、`PROJECT_STATUS.md`、`TEST_STRATEGY.md`、`DEPENDENCY_BASELINE.md`、`README.md`
- 测试：`tests/integration/iam.test.ts`

## 7. 偏离、限制与风险

1. **未实现密码修改/重置、MFA/Passkey、会话轮换、设备管理**：均不在 P4-05 范围；当前仅 bootstrap 创建单一 Owner 凭据。
2. **登录限流为单进程内存实现**：多实例或重启后会失效；接口层签名保持可替换，后续可迁移至共享存储。
3. **初始化口令传递方式**：CLI 从环境变量读取口令（建议 `read -s`）；不落盘、不写日志，但环境变量对同用户进程可见，属于本机一次性初始化可接受风险，已在脚本注释与迁移 README 记录。
4. **Cookie `Secure` 默认开启**：本地纯 HTTP 的 127.0.0.1 浏览器可能不接受 Secure Cookie；如确需本地非 TLS 调试可显式设置 `LIFEOS_COOKIE_SECURE=false`（默认保持安全）。
5. **`bootstrap_owner` 仅允许无任何 OWNER 时执行**：重建 Owner 需先由 migrator 在一次性本地库清理；不提供生产级恢复流程。
6. **API 类型检查的 `rootDir` 调整**：为跨工作空间直接引用源码而设为仓库根；未来引入 `nest build` / 项目引用时需重新设计并审批构建配置（本阶段禁止 Build）。
7. **测试库当前状态**：`lifeos_p404_dev` 的 IAM 表在最终验证后已清空（仅保留结构与迁移）；测试本身每个用例前自动清理并写入合成夹具。
8. **未落库审计日志**：登录失败/权限拒绝等审计事件尚未写入 `audit` schema（后续任务）。

## 8. Gate D 验收对照

| 验收标准（`P4-05_AUTHORIZATION.md` 第 7 节） | 结果 |
|---|---|
| M1/M2 在本机实例成功且校验和一致 | 满足 |
| 应用角色不可直接访问凭据、不可 bootstrap、非 OWNER 不可持凭据 | 满足 |
| 仅存 Argon2id PHC 与会话 token 哈希；响应/日志不泄露 | 满足 |
| 四个认证端点、Cookie 属性、CSRF、限流、错误信封 | 满足（单元 + API 集成测试） |
| 测试真实通过、`passWithNoTests: false`、类型检查通过 | 满足 |
| 未新增 npm 依赖与工作空间；未 Build/部署/Docker/NAS 服务/Git 提交 | 满足 |

**建议：接受 P4-05 交付。** 本报告保持“待 Owner 确认”；后续任务（如 `core` 数据模型、Web 登录接入或密码修改/审计）需另行授权范围。
