# P4-05 授权范围与审批记录

**文档状态：** Gate A / Gate B 已批准（Owner 指示，2026-12-22）；Gate C 已执行完成；Gate D 报告已提交，待 Owner 确认
**任务编号：** P4-05
**任务名称：** 身份凭据、会话与认证 API 内核
**创建日期：** 2026-12-22
**授权依据：** Owner 于 2026-12-22 指示「继续 P4-05，按方案 A 走」；沿用 P4-04 已批准的方案 A（Mac 本机原生 PostgreSQL 18.x 一次性开发实例）与「已批准范围内决策由 Agent 自主控制」的授权方式
**前置任务：** P4-04 身份与 workspace 数据库内核（Gate D 报告已提交；Owner 指示继续 P4-05 视为验收通过）

> 本文件是 P4-05 的授权与审批记录。所有数据库操作仅限本机一次性实例
> `lifeos_p404_dev`（`127.0.0.1:55432`）；未执行 Build、部署、Docker/NAS 服务操作、
> 非本地数据库连接或 Git commit/push。

## 1. 目标

在 P4-04 已建立的 `iam` 内核之上，补齐 V0.1 认证闭环所需的凭据、会话与 API 认证接口：

1. Owner 登录凭据存储（Argon2id PHC 哈希，不保存明文密码）；
2. 受控的 Owner/默认 workspace 初始化（bootstrap）；
3. 会话签发、解析、撤销与过期校验；
4. API 认证接口：`POST /auth/login`、`POST /auth/logout`、`GET /me`、`GET /workspaces`；
5. Cookie 安全属性、CSRF 校验、登录失败限流与统一错误信封；
6. 单元、数据库集成与 API 集成测试，全部真实运行。

## 2. 范围（In Scope）

| 编号 | 工作项 | 边界 |
|---|---|---|
| S1 | 凭据表与约束（`P4-05-M1`） | 新增 `iam.credential`；仅允许 OWNER 主体；登录名大小写不敏感唯一；仅接受 Argon2id PHC 哈希；RLS 启用且应用角色无直接权限 |
| S2 | 认证辅助函数与授权（`P4-05-M2`） | `lookup_owner_credential`、`resolve_session`、`current_default_workspace_id`、`list_current_workspaces`、`bootstrap_owner`；`SECURITY DEFINER` 固定 `search_path`；最小 EXECUTE 授权 |
| S3 | 密码学与会话工具 | 使用 Node 26 内置 `node:crypto` 的 Argon2id（不新增 npm 依赖）；opaque 会话 token（32 字节随机）；仅存 SHA-256 哈希；CSRF 令牌由会话哈希派生 |
| S4 | 认证数据访问层 | `packages/database/src/auth-repository.ts`；扩展 `iam-repository.ts` 不改变既有语义；Drizzle schema 同步 |
| S5 | Owner 初始化 | `iam.bootstrap_owner(...)`（仅 migrator 可执行）+ `scripts/bootstrap-owner.mjs`（在 runtime 运行，密码从环境读入，不打印密钥） |
| S6 | API 认证模块 | `apps/api/src/auth/*`：登录/登出/当前会话/工作空间列表；Cookie `HttpOnly; Secure; SameSite=Strict`；状态变更端点 CSRF 校验；登录失败限流 |
| S7 | 测试 | 新增单元测试（密码哈希/会话令牌/CSRF/Cookie）、数据库集成测试（凭据、bootstrap、辅助函数、权限）、API 集成测试（注入 Fastify，不监听端口） |
| S8 | 文档与证据 | 更新工程文档；提交迁移校验和、测试结果、`git diff` 摘要 |

## 3. 明确排除（Out of Scope）

- 注册、MFA/Passkey、找回密码、密码修改接口（本任务仅完成 bootstrap 时的凭据创建）；
- 业务资源接口（entity/event/inbox/document/search/AI 等）与 Web 登录界面；
- `iam` 之外的 schema（`core`、`vault`、`memory`、`audit` 等）与审计日志落库；
- 会话轮换、设备管理、跨实例分布式限流；后续任务按需设计；
- 任何 Build、部署、Docker/NAS 服务修改、非本机数据库连接、Git commit/push；
- 新增 npm 依赖、新增工作空间包或修改冻结架构/ADR。

## 4. 环境与安全边界（方案 A）

- 数据库：复用 P4-04 本机一次性实例 `lifeos_p404_dev`，PostgreSQL 18.7，监听 `127.0.0.1:55432`，数据目录 `$HOME/.cache/lifeos/pg-p404`（仓库外，可删除重建）。
- 角色：`lifeos_migrator`（schema/表/函数所有者）与 `lifeos_app`（非 superuser、非 owner、无 `BYPASSRLS`）。
- 应用角色对 `iam.credential` 无任何表级权限，仅可通过两个受控函数获得登录校验与当前会话解析结果。
- 凭据文件 `$HOME/.cache/lifeos/pg-p404.credentials` 保持 mode 600，不进入仓库；测试与运行仅通过本机环境变量读取连接串。
- API 监听默认 `127.0.0.1:3100`（仅回环）；测试使用 Fastify `inject`，不绑定端口。
- 仅使用合成测试数据；不连接 NAS/生产/共享数据库。

## 5. 审批流程（沿用 P4-04 四道闸门）

| 阶段 | 内容 | 记录 |
|---|---|---|
| Gate A | 任务范围、环境方案（方案 A）与预算 | Owner 2026-12-22 指示继续 P4-05、按方案 A 走；授权范围内决策由 Agent 自主控制 |
| Gate B | `P4-05-M1` / `P4-05-M2` 迁移与 API 设计审阅 | 审阅包见 `P4-05_GATE_B_REVIEW.md`；Owner 已授权范围与方案 A，Agent 按批准边界执行 |
| Gate C | 在本机一次性实例执行已批准迁移并运行测试 | 执行记录与结果见 `P4-05_GATE_D_REPORT.md` |
| Gate D | 交付报告与验收结论 | 报告已提交，待 Owner 确认 |

### 立即停止条件

出现以下任一情况必须停止对应操作并报告 Owner：

- 目标数据库不是本机一次性实例 `lifeos_p404_dev`；
- 需要访问 NAS、生产或共享数据库；
- 需要新 npm 依赖、新增工作空间或修改冻结架构/ADR；
- 需要 Build、部署或修改任何 Docker/NAS 服务；
- 需要读取或写入真实个人数据、真实密钥；
- 迁移或代码超出本文件第 2 节范围。

## 6. 审批记录

| 闸门 | 审批事项 | 决定 | 审批人 | 日期 | 条件与备注 |
|---|---|---|---|---|---|
| Gate A | P4-05 范围与方案 A 环境 | 批准 | Owner | 2026-12-22 | 原话「继续 P4-05，按方案 A 走」；沿用 P4-04 授权方式与边界 |
| Gate B | `P4-05-M1`（凭据表）与 `P4-05-M2`（认证函数/授权）及 API 设计 | 批准（按授权范围） | Owner 授权 / Agent 记录 | 2026-12-22 | 审阅包 `P4-05_GATE_B_REVIEW.md`；校验和见报告 |
| Gate C | 执行确认（实例：`lifeos_p404_dev @ 127.0.0.1:55432`） | 已完成 | Agent | 2026-12-22 | 已执行 M1/M2 与全部测试，证据见 `P4-05_GATE_D_REPORT.md` |
| Gate D | 验收结论 | 报告已提交，待确认 | | | 报告 `P4-05_GATE_D_REPORT.md` |

## 7. 验收标准

1. `P4-05-M1` 与 `P4-05-M2` 在本机一次性实例执行成功，SQL 校验和与 Gate B 审阅记录一致；
2. 应用角色无法直接读取/写入 `iam.credential`，无法执行 `bootstrap_owner`；不可登录非 OWNER 主体；
3. 密码仅以 Argon2id PHC 字符串存储；会话只保存 token 的 SHA-256 哈希；登录响应与日志不出现明文密码或 token；
4. API 四个认证接口工作正常：正确凭据登录、错误凭据 401（不区分账号是否存在）、限流 429、Cookie 属性正确、CSRF 缺失/错误 403、登出后会话失效、过期/撤销会话 401；
5. 单元测试、数据库集成测试、API 集成测试全部真实通过；`passWithNoTests: false`；根类型检查通过；
6. 未新增 npm 依赖与工作空间；未执行 Build、部署、Docker/NAS 操作、非本地数据库连接或 Git commit/push；
7. 文档与工程实际状态一致，全部改动可通过 `git diff` 审查。

## 8. 版本与变更

| 版本 | 日期 | 变更 | 状态 |
|---|---|---|---|
| v0.1 | 2026-12-22 | 初始授权记录（Owner 指示继续 P4-05，方案 A） | GATE_A_APPROVED |
| v0.2 | 2026-12-22 | Gate B/C 完成；提交 Gate D 报告（单元 48 + 集成 42 通过） | GATE_D_SUBMITTED |
