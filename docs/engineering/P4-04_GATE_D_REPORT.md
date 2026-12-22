# P4-04 Gate D 交付与验收报告

**状态：** 已提交，待 Owner 验收确认（Gate D）
**日期：** 2026-12-22
**任务：** P4-04 — 身份与 workspace 数据库内核
**授权依据：** `P4-04_AUTHORIZATION.md`（Gate A/B 已批准，Gate C 已授权执行）
**审阅基线：** `P4-04_GATE_B_REVIEW.md`（M1/M2 SQL 未在批准后修改，校验和不变）

> 结论先行：PostgreSQL 18.7 本机实例已就绪，`P4-04-M1/M2` 两批迁移已在一次性本地库成功执行；IAM 数据访问层与 17 项集成测试已落地并真实通过。未执行 Build、部署、NAS 服务操作、Docker 操作或 Git commit/push。

## 1. 验证结果总览

| 验证项 | 命令（在 runtime 或本机） | 结果 |
|---|---|---|
| 全工作空间类型检查 | `bash scripts/devbridge/devbridge.sh check` | **通过**（exit 0；11 个工作空间 + 测试配置） |
| 单元测试 | `pnpm test`（经 DevBridge test） | **通过**：`Test Files 4 passed (4)`，`Tests 29 passed (29)` |
| 集成测试 | `pnpm test:integration`（使用本机测试库凭据） | **通过**：`Test Files 1 passed (1)`，`Tests 17 passed (17)` |
| 迁移 M1 | `psql "$LIFEOS_TEST_MIGRATOR_URL" -v ON_ERROR_STOP=1 -f packages/database/migrations/0001_iam_schema.sql` | **成功**（exit 0，COMMIT） |
| 迁移 M2 | 同上 `0002_iam_rls.sql` | **成功**（exit 0，COMMIT） |
| 本地实例 | `pg_isready -h 127.0.0.1 -p 55432` | `accepting connections` |
| `iam` 表数量 | `select count(*) from pg_tables where schemaname='iam'` | `5` |

环境：Node `26.15.1`、pnpm `12.30.1`、TypeScript `6.0.3`、Vitest `5.1.2`、PostgreSQL `18.7`。未生成 `dist`、coverage 或其他构建产物。

## 2. 审批与执行链

| 阶段 | 内容 | 记录 |
|---|---|---|
| Gate A | 授权范围与方案 A（Mac 本机原生 PostgreSQL 18.x） | Owner 于 2026-12-22 批准 |
| Gate B | `P4-04-M1` / `P4-04-M2` 与 RLS 设计；Q1 批准两批 SQL；Q2 采用 Homebrew `postgresql@18`；Q3 凭据表延后；Q4 单 ACTIVE OWNER；Q5/Q6 按建议 | Owner 于 2026-12-22 批准，并授权 Agent 在已批准范围内自主推进 |
| Gate C | 安装、初始化、迁移、测试执行 | 2026-12-22 完成，证据见本报告 |
| Gate D | 验收结论 | 待 Owner 确认 |

## 3. 本机开发数据库实例

| 项目 | 实际值 |
|---|---|
| PostgreSQL | `18.7 (Homebrew)`，二进制 `/opt/homebrew/opt/postgresql@18/bin` |
| 实例数据库 | `lifeos_p404_dev`（owner：`lifeos_migrator`） |
| 监听 | `127.0.0.1:55432`（仅回环） |
| 数据目录 | `$HOME/.cache/lifeos/pg-p404`（仓库外，一次性可重建） |
| 日志 | `$HOME/.cache/lifeos/pg-p404.log` |
| 应用角色 | `lifeos_app`：LOGIN，NOSUPERUSER，NOCREATEDB，NOCREATEROLE，NOBYPASSRLS |
| 迁移角色 | `lifeos_migrator`：LOGIN，NOSUPERUSER，NOCREATEDB，NOCREATEROLE，NOBYPASSRLS；schema/表/函数 owner |
| 本地凭据 | `$HOME/.cache/lifeos/pg-p404.credentials`（mode 600，不在仓库；仅含本机测试 URL） |
| 数据内容 | 仅集成测试合成夹具；测试之间 TRUNCATE 清理；不含任何真实资料 |

安装说明：Homebrew 的 `postinstall` 因当前环境 `sandbox-exec` 限制未完整执行，但 `18.7` 二进制已安装；随后补齐了 `/opt/homebrew/{share,include,lib}/postgresql@18` 版本化链接并成功初始化专用实例。未使用、未修改任何 NAS 或 Docker 服务。

## 4. 迁移执行与数据库对象

- 迁移以 `lifeos_migrator` 通过 TCP + SCRAM 认证执行，使用 `ON_ERROR_STOP=1`；两批均 COMMIT。
- 审批后 SQL 未修改，校验和与 Gate B 一致：
  - `0001_iam_schema.sql`：`8033fab2d68943157b89b166a52e18e95e4228a68d42c0732294a104a1f295e3`
  - `0002_iam_rls.sql`：`b656ef44b02a8fae7e603435a18bab04d4ca00072bc4bdb32f7630f2f3f8ff6e`
- 实际对象：`iam` schema；4 个枚举；5 张表（`principal`、`workspace`、`membership`、`grant`、`session`）；`principal_single_active_owner` 等索引；`principal_touch_updated_at` 触发器；7 个辅助/触发器函数；5 张表全部启用 RLS。
- 应用角色 `lifeos_app`：五表 SELECT；`principal`/`membership`/`grant`/`session` INSERT；仅列级 UPDATE（`principal.display_name/status`、`workspace.name`、`membership.role/status/revoked_at`、`grant.revoked_at`、`session.last_seen_at/revoked_at`）；无任何 DELETE；无 `workspace` INSERT。
- 上下文辅助函数与策略已在真实 PostgreSQL 18.7 上验证，未发现策略递归或权限绕过。

## 5. IAM 数据访问层（S5）

新增 `packages/database/src/iam-repository.ts`：

- 事务与上下文：`withTransaction`、`withIdentityTransaction`、`setIdentityContext`（使用 `set_config(..., true)` 事务级设置）。
- Principal：`createPrincipal`、`findPrincipalById`、`renamePrincipal`、`setPrincipalStatus`。
- Workspace：`findWorkspaceById`、`renameWorkspace`。
- Membership：`createMembership`、`findMembership`、`listMemberships`、`updateMembershipRole`、`revokeMembership`。
- Grant：`createGrant`、`findGrantById`、`listGrants`、`revokeGrant`。
- Session：`createSession`、`findSessionById`、`listSessions`、`touchSession`、`revokeSession`。

新增 `packages/database/src/pg.d.ts` 为已存在的 `pg` 8.23.1 提供最小环境类型声明，**未新增任何 npm 依赖**，未修改 `pnpm-lock.yaml`。

## 6. 集成测试覆盖（T01–T12，全部真实通过）

文件：`tests/integration/iam.test.ts`；独立配置：`vitest.integration.config.ts`（`passWithNoTests: false`，串行执行）。夹具由 `lifeos_migrator` 写入，业务断言在 `lifeos_app` 连接下执行。

| 用例 | 覆盖 | 结果 |
|---|---|---|
| T01 | 仅 5 张 IAM 表、4 个枚举、关键索引与触发器 | 通过 |
| T02 | 5 表 RLS 启用；`lifeos_app` 非 superuser/非 bypassrls；表 owner 为 migrator | 通过 |
| T03 | 无 DELETE、无 workspace INSERT；列级 UPDATE 边界 | 通过 |
| T04 | 无上下文时五表均返回 0 行 | 通过 |
| T05 | workspace 不匹配、成员撤销/停用、主体停用、workspace 停用、非法 GUC 值均拒绝/报错 | 通过 |
| T06 | workspace A/B 隔离；owner 与 agent 可见范围 | 通过 |
| T07 | owner 创建 Agent/成员/授权、重命名空间与主体；拒绝创建 OWNER/停用主体；应用角色不可建 workspace | 通过 |
| T08 | Agent 不可写 principal/membership/grant；不可重命名空间/改角色/撤销 | 通过 |
| T09 | 成员撤销立即失去访问；grant 撤销后仅只读保留（`revoked_at` 非空），应用层拒绝 | 通过 |
| T10 | 第二个 ACTIVE OWNER、空字段、空 actions、敏感级别越界、过期非法、短/重复 token_hash、空 ip_hash 等均被约束拒绝 | 通过 |
| T11 | 仅本人可见/更新自己的 session；跨主体拒绝；`token_hash` 篡改因列权限被拒绝 | 通过 |
| T12 | `updated_at` 触发器刷新；删除被引用主体触发 RESTRICT（SQLSTATE 23001） | 通过 |

## 7. 实现澄清与偏差

1. **`createPrincipal` 不使用 `RETURNING`**：新 principal 尚未建立 membership，按已批准 SELECT 策略对当前上下文不可见，`INSERT ... RETURNING` 会被 SELECT 策略拒绝。实现改为由 Node 生成 UUID、插入后返回 `{ id, principalType, displayName, status }`；需要完整时间戳时应在建立 membership 后用 `findPrincipalById` 读取。RLS 策略未修改。
2. **撤销后的 grant 可见性**：所属主体仍可只读看到自己的已撤销 grant（`revoked_at` 非空），便于审计与前端展示；权限判定由应用层 `canAccess` 拒绝。此点较 Gate B 测试计划 T09 原始文字宽松，但与已批准 SQL 策略一致，特此记录。
3. **首轮测试失败均已修正**：`RETURNING` 与 RLS 交互（上述 1）、测试事务内多次错误断言导致事务中止（改为独立事务）、RESTRICT 错误码为 `23001`、非法 GUC 测试改在 workspace 上下文求值处验证（确认 fail closed）。修正仅涉及测试与 repository，不涉及迁移 SQL。
4. **凭据表未纳入**：按 Q3 建议延后为 `P4-04-M3` 或 P4-05 单独设计审批；当前 `iam` 不含密码/Argon2id 存储，Owner 登录尚不可实现。
5. **workspace 初始数据**：迁移只创建结构；Owner/workspace/bootstrap 种子与 API 尚未实现，集成测试夹具由 migrator 直接写入。

## 8. 文件变更清单（P4-04 相关）

**新增（未跟踪）**

- `docs/engineering/P4-04_AUTHORIZATION.md`
- `docs/engineering/P4-04_GATE_B_REVIEW.md`
- `docs/engineering/P4-04_GATE_D_REPORT.md`
- `packages/database/migrations/0001_iam_schema.sql`
- `packages/database/migrations/0002_iam_rls.sql`
- `packages/database/src/iam-repository.ts`
- `packages/database/src/pg.d.ts`
- `tests/integration/iam.test.ts`
- `vitest.integration.config.ts`

**更新**

- `packages/database/src/schema/iam.ts`（对齐 M1 约束/索引；保留原有导出名）
- `packages/database/migrations/README.md`
- `package.json`（新增 `test:integration`）
- `tsconfig.core.json`（纳入集成测试、集成配置与 `pg.d.ts`）
- `docs/engineering/PHASE4_TASKS.md`
- `docs/engineering/PROJECT_STATUS.md`
- `docs/engineering/TEST_STRATEGY.md`
- `docs/engineering/DEPENDENCY_BASELINE.md`

无 `pnpm-lock.yaml` 变更；无 Build 产物；无 Git commit/push。

## 9. 未完成事项与风险

- **Owner 凭据与登录**：`iam.credential`（Argon2id 哈希）尚未设计/迁移；进入 API 认证前必须补上并重新走 Gate B。
- **Bootstrap 与 Seed**：单一 ACTIVE OWNER、默认 workspace、初始成员关系尚无受控初始化脚本；当前库仅有测试夹具。
- **API/Worker 集成**：尚无 API 路由或 Worker 调用 repository；`canAccess` 与 RLS 的组合边界待接口层测试。
- **RLS 上下文纪律**：依赖应用每个事务调用 `set_config(..., true)`；连接池泄漏会话级设置或应用遗漏设置会导致拒绝（安全故障闭），必须由后续 API 数据层强制封装。
- **本地实例状态**：`lifeos_p404_dev` 当前仍在 `127.0.0.1:55432` 运行并保留用于复核；如需停止可执行 `pg_ctl -D "$HOME/.cache/lifeos/pg-p404" stop`，数据目录可随时删除重建。不得将该实例用于真实数据。
- **迁移能力边界**：本批为初始基线，回滚方式为删除/重建一次性本地库；后续增量迁移必须具备独立 up/down 审阅。
- **环境修复**：Homebrew postinstall 因沙箱限制未完成，版本化链接由手工补齐；未来升级 PostgreSQL 时需重新核对。
- **凭据文件**：`~/.cache/lifeos/pg-p404.credentials` 仅本机保存测试数据库密码，禁止进入仓库或备份到共享位置。

## 10. Gate D 验收结论

对照 Gate B 第 7 节与授权文档第 7 节验收标准：schema 与约束、M1/M2 执行、RLS 默认拒绝与跨空间隔离、token 哈希约束、真实测试执行、类型检查、禁止事项遵守、改动可通过 `git diff` 审查，均已满足。

**建议：接受 P4-04 交付。** 本报告状态保持“待 Owner 验收确认”；Gate D 审批栏由 Owner 填写后，再进入 P4-05 或下一项独立授权任务。
